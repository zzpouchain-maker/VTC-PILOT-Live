-- ============================================================================
-- VTC-Profit Live — Suppression de compte et de toutes les données (RGPD / Google Play)
-- À coller une seule fois dans : Supabase Dashboard -> SQL Editor -> Run
--
-- Objectifs :
--   1. Permettre au chauffeur connecté (authenticated) de supprimer définitivement
--      son propre compte (auth.users) et toutes ses données applicatives.
--   2. Respecter l'obligation Google Play « Suppression de compte intégrée à l'app ».
--   3. Empêcher tout appel anonyme ou suppression d'un autre utilisateur (auth.uid()).
-- ============================================================================

create or replace function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_table text;
  v_user_tables text[] := array[
    'courses',
    'courses_prives',
    'course_analyse',
    'charges_fixes',
    'depense_ponctuelle',
    'TempsdeTravailJournalier',
    'user_unlocks',
    'ocr_daily_usage'
  ];
begin
  if v_user_id is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;

  -- Suppression de toutes les tables liées par user_id
  foreach v_table in array v_user_tables loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('delete from public.%I where user_id = $1', v_table) using v_user_id;
    end if;
  end loop;

  -- Suppression du profil applicatif
  if to_regclass('public.users') is not null then
    delete from public.users where id = v_user_id;
  end if;

  -- Suppression définitive du compte d'authentification Supabase
  delete from auth.users where id = v_user_id;

  return jsonb_build_object(
    'ok', true,
    'deletedAuthUser', true
  );
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated, service_role;
