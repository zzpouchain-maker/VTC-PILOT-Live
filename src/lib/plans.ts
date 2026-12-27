export type PlanTier = 'free' | 'pro' | 'premium';
export type PaidPlanTier = 'pro' | 'premium';

export interface PlanPricingInfo {
  id: PaidPlanTier;
  label: string;
  tagline: string;
  price: string;
  period: string;
  googlePlayProductId: string;
}

/**
 * Single source of truth for public in-app subscription pricing.
 * Founder pricing (5,99 € / 9,99 €) is reserved exclusively for waitlist
 * subscribers via a private checkout link or promo code on the sales site.
 */
export const PLAN_PRICING: Record<PaidPlanTier, PlanPricingInfo> = {
  pro: {
    id: 'pro',
    label: 'PRO',
    tagline: 'L’essentiel pour rouler rentable au quotidien.',
    price: '7,99 €',
    period: '/mois',
    googlePlayProductId: 'vtc_profit_pro_monthly',
  },
  premium: {
    id: 'premium',
    label: 'PREMIUM',
    tagline: 'Gestion financière, TVA et scans OCR 100 % automatisés.',
    price: '12,99 €',
    period: '/mois',
    googlePlayProductId: 'vtc_profit_premium_monthly',
  },
};

export const SUBSCRIPTION_TERMS_TEXT =
  'Sans engagement · Résiliable à tout moment depuis Google Play ou votre espace abonnement.';

export function parsePlanTier(plan?: string | null): PlanTier {
  const norm = (plan || '').trim().toLowerCase();
  if (!norm) return 'free';
  if (norm === 'premium' || norm === 'vip' || norm === 'max' || norm === 'ultimate') {
    return 'premium';
  }
  if (norm === 'pro' || norm === 'active' || norm === 'plus') {
    return 'pro';
  }
  return 'free';
}

export function hasPlanAccess(current: PlanTier, required: PaidPlanTier): boolean {
  if (current === 'premium') return true;
  if (current === 'pro' && required === 'pro') return true;
  return false;
}

/**
 * Daily OCR scan limits applied when a user accesses an OCR module via
 * the free/rewarded-video 24h unlock (unlimited on the corresponding paid tier).
 */
export const OCR_DAILY_VIDEO_LIMITS = {
  ocr_bulle: 5,
  ocr_justificatifs: 3,
} as const;

export type OcrQuotaFeature = keyof typeof OCR_DAILY_VIDEO_LIMITS;

export function isOcrQuotaFeature(feature: string): feature is OcrQuotaFeature {
  return feature === 'ocr_bulle' || feature === 'ocr_justificatifs';
}

