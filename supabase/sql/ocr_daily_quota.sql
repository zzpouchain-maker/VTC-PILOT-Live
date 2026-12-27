-- ============================================================================
-- VTC-Profit Live — Quotas quotidiens OCR côté serveur (Supabase)
-- À coller une seule fois dans : Supabase Dashboard -> SQL Editor -> Run
--
-- Objectifs :
--   1. Empêcher le contournement du quota OCR en vidant le cache du navigateur.
--   2. Limiter en mode Gratuit / Vidéo :
--        - ocr_bulle         : 5 scans / jour (illimité dès PRO / PREMIUM)
--        - ocr_justificatifs : 3 scans / jour (illimité dès PREMIUM)
--   3. Réinitialisation automatique chaque jour à minuit (heure de Paris).
-- ============================================================================

create table if not exists public.ocr_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null default (timezone('Europe/Paris', now())::date),
  feature text not null check (feature in ('ocr_bulle', 'ocr_justificatifs')),
  scans_count integer not null default 0 check (scans_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date, feature)
);

-- Index utile pour le suivi / nettoyage périodique
create index if not exists idx_ocr_daily_usage_date
  on public.ocr_daily_usage (usage_date);

-- Sécurité RLS : le chauffeur peut UNIQUEMENT LIRE son propre compteur.
-- Aucune politique INSERT / UPDATE / DELETE n'est accordée au client,
-- donc impossible de remettre le compteur à zéro depuis le navigateur ou l'APK.
alter table public.ocr_daily_usage enable row level security;

drop policy if exists "ocr_daily_usage_select_own" on public.ocr_daily_usage;
create policy "ocr_daily_usage_select_own"
  on public.ocr_daily_usage
  for select
  to authenticated
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- Fonction interne de calcul de droits selon public.users.statut_abonnement
-- ----------------------------------------------------------------------------
create or replace function public.ocr_feature_is_unlimited(
  p_plan text,
  p_feature text
)
returns boolean
language sql
immutable
as $$
  select case
    when lower(coalesce(trim(p_plan), '')) in ('premium', 'vip', 'max', 'ultimate') then true
    when p_feature = 'ocr_bulle'
      and lower(coalesce(trim(p_plan), '')) in ('pro', 'active', 'plus') then true
    else false
  end;
$$;

revoke all on function public.ocr_feature_is_unlimited(text, text) from public, anon;
grant execute on function public.ocr_feature_is_unlimited(text, text) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- RPC 1 : Lire le statut du quota OCR du jour (pour affichage dans l'appli)
-- ----------------------------------------------------------------------------
create or replace function public.get_ocr_daily_quota_status()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (timezone('Europe/Paris', now())::date);
  v_plan text := 'Free';
  v_bulle_used integer := 0;
  v_justif_used integer := 0;
  v_bulle_limit constant integer := 5;
  v_justif_limit constant integer := 3;
  v_bulle_unlimited boolean := false;
  v_justif_unlimited boolean := false;
begin
  if v_user_id is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;

  select coalesce(u.statut_abonnement, 'Free')
    into v_plan
  from public.users u
  where u.id = v_user_id;

  v_bulle_unlimited := public.ocr_feature_is_unlimited(v_plan, 'ocr_bulle');
  v_justif_unlimited := public.ocr_feature_is_unlimited(v_plan, 'ocr_justificatifs');

  select coalesce(max(case when feature = 'ocr_bulle' then scans_count end), 0),
         coalesce(max(case when feature = 'ocr_justificatifs' then scans_count end), 0)
    into v_bulle_used, v_justif_used
  from public.ocr_daily_usage
  where user_id = v_user_id
    and usage_date = v_today;

  return jsonb_build_object(
    'date', v_today::text,
    'ocr_bulle', jsonb_build_object(
      'unlimited', v_bulle_unlimited,
      'used', v_bulle_used,
      'limit', v_bulle_limit,
      'remaining', case when v_bulle_unlimited then -1 else greatest(0, v_bulle_limit - v_bulle_used) end
    ),
    'ocr_justificatifs', jsonb_build_object(
      'unlimited', v_justif_unlimited,
      'used', v_justif_used,
      'limit', v_justif_limit,
      'remaining', case when v_justif_unlimited then -1 else greatest(0, v_justif_limit - v_justif_used) end
    )
  );
end;
$$;

revoke all on function public.get_ocr_daily_quota_status() from public, anon;
grant execute on function public.get_ocr_daily_quota_status() to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- RPC 2 : Vérifier ET consommer 1 scan OCR de façon atomique (anti-abus)
-- ----------------------------------------------------------------------------
create or replace function public.check_and_consume_ocr_quota(p_feature text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (timezone('Europe/Paris', now())::date);
  v_plan text := 'Free';
  v_limit integer;
  v_new_count integer;
  v_current_count integer;
begin
  if v_user_id is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;

  if p_feature = 'ocr_bulle' then
    v_limit := 5;
  elsif p_feature = 'ocr_justificatifs' then
    v_limit := 3;
  else
    raise exception 'Module OCR invalide : %', p_feature using errcode = '22023';
  end if;

  select coalesce(u.statut_abonnement, 'Free')
    into v_plan
  from public.users u
  where u.id = v_user_id;

  if public.ocr_feature_is_unlimited(v_plan, p_feature) then
    return jsonb_build_object(
      'allowed', true,
      'unlimited', true,
      'feature', p_feature,
      'date', v_today::text,
      'used', 0,
      'limit', v_limit,
      'remaining', -1
    );
  end if;

  -- Incrément atomique : ne réussit que si le compteur actuel est < v_limit
  insert into public.ocr_daily_usage (user_id, usage_date, feature, scans_count, updated_at)
  values (v_user_id, v_today, p_feature, 1, now())
  on conflict (user_id, usage_date, feature) do update
    set scans_count = public.ocr_daily_usage.scans_count + 1,
        updated_at = now()
    where public.ocr_daily_usage.scans_count < v_limit
  returning scans_count into v_new_count;

  if v_new_count is not null then
    return jsonb_build_object(
      'allowed', true,
      'unlimited', false,
      'feature', p_feature,
      'date', v_today::text,
      'used', v_new_count,
      'limit', v_limit,
      'remaining', greatest(0, v_limit - v_new_count)
    );
  end if;

  -- Quota déjà atteint pour aujourd'hui
  select coalesce(scans_count, v_limit)
    into v_current_count
  from public.ocr_daily_usage
  where user_id = v_user_id
    and usage_date = v_today
    and feature = p_feature;

  return jsonb_build_object(
    'allowed', false,
    'unlimited', false,
    'feature', p_feature,
    'date', v_today::text,
    'used', v_current_count,
    'limit', v_limit,
    'remaining', 0
  );
end;
$$;

revoke all on function public.check_and_consume_ocr_quota(text) from public, anon;
grant execute on function public.check_and_consume_ocr_quota(text) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Bonus optionnel : exemple de vérification à ajouter au tout début de
-- votre Supabase Edge Function `analyse-course` (avant l'appel OCR/IA) :
--
--   const { data: quota, error: quotaErr } = await supabaseUserClient.rpc(
--     'check_and_consume_ocr_quota',
--     { p_feature: 'ocr_bulle' }
--   );
--   if (quotaErr || !quota?.allowed) {
--     return new Response(
--       JSON.stringify({
--         error: `Quota quotidien OCR atteint (${quota?.used ?? 5}/${quota?.limit ?? 5}).`,
--         quota,
--       }),
--       { status: 429, headers: { 'Content-Type': 'application/json' } }
--     );
--   }
-- ----------------------------------------------------------------------------
