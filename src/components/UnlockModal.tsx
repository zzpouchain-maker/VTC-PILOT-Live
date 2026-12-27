import React, { useEffect, useRef, useState } from 'react';
import { Check, Crown, Film, Lock, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import {
  FEATURE_META,
  useEntitlements,
} from '../hooks/useEntitlements';
import {
  isOcrQuotaFeature,
  PaidPlanTier,
  PLAN_PRICING,
  SUBSCRIPTION_TERMS_TEXT,
} from '../lib/plans';

export const UnlockModal: React.FC = () => {
  const { refreshProfile } = useAuth();
  const {
    paywallFeature,
    planTier,
    isFeatureUnlocked,
    getOcrQuotaStatus,
    closePaywall,
    unlockFeatureWithVideo,
  } = useEntitlements();

  const [watchingAd, setWatchingAd] = useState(false);
  const [adSecondsLeft, setAdSecondsLeft] = useState(5);
  const [selectedInfoTier, setSelectedInfoTier] = useState<PaidPlanTier | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const completingRef = useRef(false);

  useEffect(() => {
    completingRef.current = false;
    setWatchingAd(false);
    setAdSecondsLeft(5);
    setSelectedInfoTier(null);
    setErrorMsg(null);
  }, [paywallFeature]);

  useEffect(() => {
    if (!paywallFeature) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        completingRef.current = false;
        setWatchingAd(false);
        closePaywall();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paywallFeature, closePaywall]);

  useEffect(() => {
    if (!watchingAd || !paywallFeature) return;

    if (adSecondsLeft <= 0) {
      if (completingRef.current) return;
      completingRef.current = true;
      void unlockFeatureWithVideo(paywallFeature).then((res) => {
        completingRef.current = false;
        setWatchingAd(false);
        if (res.ok) {
          closePaywall();
        } else {
          setErrorMsg(res.error || 'Impossible de valider le déblocage.');
        }
      });
      return;
    }

    const timer = window.setTimeout(() => {
      setAdSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [watchingAd, adSecondsLeft, paywallFeature, unlockFeatureWithVideo, closePaywall]);

  if (!paywallFeature) return null;

  const meta = FEATURE_META[paywallFeature];
  const requiresPremium = meta.requiredTier === 'premium';
  const isSubscriptionOnly = Boolean(meta.subscriptionOnly);
  const proPlan = PLAN_PRICING.pro;
  const premiumPlan = PLAN_PRICING.premium;
  const ocrQuota = isOcrQuotaFeature(paywallFeature) ? getOcrQuotaStatus(paywallFeature) : null;
  const isUnlockedByVideo = isFeatureUnlocked(paywallFeature) && Boolean(ocrQuota && !ocrQuota.unlimited);

  const handleCloseModal = () => {
    completingRef.current = false;
    setWatchingAd(false);
    closePaywall();
  };

  const handleWatchVideo = async () => {
    if (isSubscriptionOnly) return;
    setErrorMsg(null);
    setSelectedInfoTier(null);
    completingRef.current = false;

    if (window.VtcPilotNative?.showRewardedAd) {
      setWatchingAd(true);
      try {
        const rewarded = await window.VtcPilotNative.showRewardedAd(paywallFeature);
        if (rewarded) {
          await unlockFeatureWithVideo(paywallFeature);
          closePaywall();
        } else {
          setErrorMsg('La vidéo doit être visionnée jusqu’à la fin pour débloquer ce module.');
        }
      } catch {
        setErrorMsg('Vidéo indisponible pour le moment.');
      } finally {
        setWatchingAd(false);
      }
      return;
    }

    setAdSecondsLeft(5);
    setWatchingAd(true);
  };

  const handleSubscribe = async (tier: PaidPlanTier) => {
    setErrorMsg(null);
    if (window.VtcPilotNative?.purchaseProSubscription) {
      const ok = await window.VtcPilotNative.purchaseProSubscription(tier);
      if (ok) {
        await refreshProfile();
        closePaywall();
      }
      return;
    }
    setSelectedInfoTier(tier);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Débloquer ${meta.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="relative w-full max-w-lg max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-700/80 bg-[#0A1224] text-white shadow-2xl shadow-black/80">
        {/* Hero header */}
        <div className="relative h-28 sm:h-32 w-full overflow-hidden bg-[#060C18]">
          <img
            src="/assets/aistudio/Capture_d__cran_2026-11-27_235250_3793c146.png"
            alt="VTC-Profit Live Abonnements"
            className="h-full w-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#0A1224] via-[#0A1224]/60 to-transparent"
          />
          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Fermer"
            className="absolute top-3.5 right-3.5 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-slate-950/85 text-slate-100 hover:bg-slate-900 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="absolute bottom-3 left-5 right-14 flex items-center gap-2">
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                requiresPremium
                  ? 'bg-amber-500/20 border-amber-400/40 text-amber-400'
                  : 'bg-cyan-500/20 border-cyan-400/40 text-cyan-300'
              }`}
            >
              <Lock className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  requiresPremium ? 'text-amber-400' : 'text-cyan-300'
                }`}
              >
                Inclus dès {requiresPremium ? 'PREMIUM' : 'PRO'}
              </p>
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                {meta.title}
              </h2>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-3.5">
          {watchingAd ? (
            <div className="rounded-2xl border border-cyan-500/40 bg-[#070E1D] p-5 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
                <Film className="h-6 w-6 animate-pulse" />
              </div>
              <div>
                <p className="font-display text-base font-bold text-white">
                  Publicité récompensée en cours...
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Simulation Web (futur lecteur AdMob Android) · Déblocage 24 h dans{' '}
                  <span className="font-mono-nums font-bold text-cyan-300">{adSecondsLeft} s</span>
                </p>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-1000"
                  style={{ width: `${((5 - adSecondsLeft) / 5) * 100}%` }}
                />
              </div>
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Annuler et fermer</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="text-xs text-slate-300 leading-relaxed">{meta.subtitle}</p>

              <ul className="space-y-1.5 rounded-2xl border border-slate-800 bg-[#070E1D] p-3 text-xs text-slate-200">
                {meta.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>

              {errorMsg && (
                <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs text-red-300">
                  {errorMsg}
                </div>
              )}

              {/* Option 1: Rewarded video 24h (hidden for subscription-only modules) */}
              {isSubscriptionOnly ? (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-1">
                  <p className="font-display text-sm font-bold text-amber-200 flex items-center gap-1.5">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>Réservé aux abonnés {requiresPremium ? 'PREMIUM' : 'PRO & PREMIUM'}</span>
                  </p>
                  <p className="text-[11px] text-amber-100/85 leading-relaxed">
                    Les données de vols en temps réel ne sont pas accessibles via l’essai vidéo 24 h. Les gares SNCF restent disponibles en gratuit (1 favori) et en essai vidéo 24 h.
                  </p>
                </div>
              ) : ocrQuota && ocrQuota.exhausted ? (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-1.5">
                  <p className="font-display text-sm font-bold text-rose-200">
                    Quota quotidien OCR atteint ({ocrQuota.used}/{ocrQuota.limit} aujourd’hui)
                  </p>
                  <p className="text-[11px] text-rose-100/85 leading-relaxed">
                    En mode gratuit / vidéo, l’OCR est limité à{' '}
                    <strong>{ocrQuota.limit} scans par jour</strong>. Votre compteur repartira à
                    zéro demain, ou passez en{' '}
                    <strong>{requiresPremium ? 'PREMIUM' : 'PRO'}</strong> pour scanner en illimité
                    dès maintenant.
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-cyan-500/35 bg-cyan-500/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Film className="h-4 w-4 text-cyan-300" />
                      <span className="font-display text-sm font-bold text-white">
                        {isUnlockedByVideo
                          ? 'Accès vidéo actif'
                          : `Essai gratuit · ${meta.videoDurationHours} h`}
                      </span>
                    </div>
                    <span className="font-mono-nums text-[11px] font-bold text-cyan-300">
                      {ocrQuota && !ocrQuota.unlimited
                        ? `Max ${ocrQuota.limit} scans/j`
                        : '1 vidéo'}
                    </span>
                  </div>
                  {ocrQuota && !ocrQuota.unlimited && (
                    <p className="text-[11px] text-cyan-100/80">
                      Quota gratuit/vidéo : <strong>{ocrQuota.remaining}/{ocrQuota.limit}</strong>{' '}
                      scans restants aujourd’hui (illimité dès{' '}
                      {requiresPremium ? 'PREMIUM' : 'PRO'}).
                    </p>
                  )}
                  {!isUnlockedByVideo && (
                    <button
                      type="button"
                      onClick={handleWatchVideo}
                      className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
                    >
                      <Film className="h-4 w-4" />
                      <span>Regarder 1 vidéo · Débloquer {meta.videoDurationHours} h</span>
                    </button>
                  )}
                </div>
              )}

              {/* Options 2 & 3: PRO vs PREMIUM */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {!requiresPremium && (
                  <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex flex-col justify-between gap-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="inline-flex items-center gap-1 font-display text-sm font-bold text-emerald-300">
                          <ShieldCheck className="h-4 w-4" />
                          {proPlan.label}
                        </span>
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-200">
                          Quotidien
                        </span>
                      </div>
                      <p className="font-mono-nums text-lg font-extrabold text-white leading-none">
                        {proPlan.price}
                        <span className="text-[11px] font-medium text-slate-300">/mois</span>
                      </p>
                      <p className="text-[11px] text-slate-300 leading-snug">
                        Zéro pub, Bulle &amp; OCR courses, Import CSV, Stats &amp; Événements.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSubscribe('pro')}
                      className="w-full min-h-[40px] rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
                    >
                      Choisir PRO
                    </button>
                  </div>
                )}

                <div
                  className={`${
                    requiresPremium ? 'sm:col-span-2' : ''
                  } rounded-2xl border border-amber-500/45 bg-gradient-to-br from-amber-500/15 via-emerald-500/10 to-transparent p-3.5 flex flex-col justify-between gap-2.5`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 font-display text-sm font-bold text-amber-300">
                        <Crown className="h-4 w-4" />
                        {premiumPlan.label}
                      </span>
                      <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-200">
                        {planTier === 'pro' ? 'Mise à niveau' : 'Complet'}
                      </span>
                    </div>
                    <p className="font-mono-nums text-lg font-extrabold text-white leading-none">
                      {premiumPlan.price}
                      <span className="text-[11px] font-medium text-slate-300">/mois</span>
                    </p>
                    <p className="text-[11px] text-slate-300 leading-snug">
                      Tout PRO + OCR factures/tickets, Zones rentables, Finances TVA/CA3, M vs M-1 &amp; Exports CSV/PDF.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSubscribe('premium')}
                    className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Passer PREMIUM · {premiumPlan.price}/mois</span>
                  </button>
                </div>
              </div>

              <p className="text-center text-[10px] font-medium text-slate-400 leading-snug">
                {SUBSCRIPTION_TERMS_TEXT}
              </p>

              {selectedInfoTier && (
                <div className="rounded-xl border border-amber-400/35 bg-slate-950/80 p-3 text-[11px] text-slate-200 leading-snug">
                  L’abonnement <strong>{PLAN_PRICING[selectedInfoTier].label}</strong> ({PLAN_PRICING[selectedInfoTier].price}/mois) s’active directement depuis l’application Android (Google Play) une fois installée.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
