import React from 'react';
import { Clock, Crown, Film, Lock, ShieldCheck } from 'lucide-react';
import {
  FEATURE_META,
  formatRemainingDuration,
  useEntitlements,
} from '../hooks/useEntitlements';
import { hasPlanAccess, PLAN_PRICING } from '../lib/plans';
import { UnlockFeature } from '../types/vtc';

interface FeatureLockCardProps {
  feature: UnlockFeature;
  compact?: boolean;
  extraAction?: React.ReactNode;
}

export const FeatureLockCard: React.FC<FeatureLockCardProps> = ({
  feature,
  compact = false,
  extraAction,
}) => {
  const { openPaywall } = useEntitlements();
  const meta = FEATURE_META[feature];
  const plan = PLAN_PRICING[meta.requiredTier];
  const isPremiumFeature = meta.requiredTier === 'premium';

  return (
    <div
      className={`rounded-2xl border ${
        isPremiumFeature ? 'border-amber-500/35' : 'border-cyan-500/30'
      } bg-slate-950/5 dark:bg-[#0A1224] ${
        compact ? 'p-4 sm:p-5' : 'p-6 sm:p-8'
      } flex flex-col items-center text-center space-y-3.5`}
    >
      <div
        className={`flex h-12 w-12 items-center justify-center rounded-2xl border ${
          isPremiumFeature
            ? 'border-amber-500/40 bg-amber-500/15 text-amber-500 dark:text-amber-400'
            : 'border-cyan-500/35 bg-cyan-500/15 text-cyan-500 dark:text-cyan-400'
        }`}
      >
        <Lock className="h-5 w-5" />
      </div>

      <div className="max-w-md space-y-1">
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            isPremiumFeature
              ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-300'
              : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300'
          }`}
        >
          {isPremiumFeature ? <Crown className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
          Inclus dès {plan.label}
        </span>
        <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
          {meta.title}
        </h3>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          {meta.subtitle}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => openPaywall(feature)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-cyan-600/20 hover:bg-cyan-500 transition-colors"
        >
          <Film className="h-4 w-4" />
          <span>Débloquer {meta.videoDurationHours} h (1 vidéo)</span>
        </button>

        <button
          type="button"
          onClick={() => openPaywall(feature)}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition-colors ${
            isPremiumFeature
              ? 'border-amber-500/45 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
              : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
          }`}
        >
          <Crown className="h-4 w-4" />
          <span>
            {plan.label} · {plan.price}
            {plan.period}
          </span>
        </button>

        {extraAction}
      </div>
    </div>
  );
};

export const UnlockCountdownBadge: React.FC<{
  feature: UnlockFeature;
  showTitle?: boolean;
}> = ({ feature, showTitle = false }) => {
  const { planTier, getUnlockRemainingMs } = useEntitlements();
  const meta = FEATURE_META[feature];
  if (meta && hasPlanAccess(planTier, meta.requiredTier)) return null;
  const remaining = getUnlockRemainingMs(feature);
  if (remaining <= 0) return null;

  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-600 dark:text-cyan-300 whitespace-nowrap">
      <Clock className="h-3 w-3 shrink-0" />
      <span>
        {showTitle ? `${meta.title} · ` : 'Débloqué · '}
        <span className="font-mono-nums">{formatRemainingDuration(remaining)}</span>
      </span>
    </span>
  );
};
