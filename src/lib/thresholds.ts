import { DriverSettings } from '../types/vtc';

export type ThresholdTier = 'vert' | 'jaune' | 'rouge';

export const TIER_STYLES: Record<
  ThresholdTier,
  {
    text: string;
    bg: string;
    softBg: string;
    border: string;
    label: string;
  }
> = {
  vert: {
    text: 'text-emerald-600 dark:text-emerald-400',
    bg: 'bg-emerald-500',
    softBg: 'bg-emerald-500/12',
    border: 'border-emerald-500/35',
    label: 'Optimal',
  },
  jaune: {
    text: 'text-amber-600 dark:text-amber-400',
    bg: 'bg-amber-400',
    softBg: 'bg-amber-400/12',
    border: 'border-amber-400/40',
    label: 'Moyen',
  },
  rouge: {
    text: 'text-red-600 dark:text-red-400',
    bg: 'bg-red-500',
    softBg: 'bg-red-500/12',
    border: 'border-red-500/35',
    label: 'Sous seuil',
  },
};

export function getKmTier(euroPerKm: number, settings: DriverSettings): ThresholdTier {
  if (euroPerKm >= settings.seuilVert) return 'vert';
  if (euroPerKm >= settings.seuilRouge) return 'jaune';
  return 'rouge';
}

export function getHourlyTier(euroPerHour: number, settings: DriverSettings): ThresholdTier {
  if (euroPerHour >= settings.seuilRentabilite) return 'vert';
  if (euroPerHour >= settings.seuilRentabilite * 0.7) return 'jaune';
  return 'rouge';
}

export function getGoalTier(progressPct: number): ThresholdTier {
  if (progressPct >= 80) return 'vert';
  if (progressPct >= 40) return 'jaune';
  return 'rouge';
}

export function getMarginTier(margin: number, baseRevenue?: number): ThresholdTier {
  if (margin <= 0) return 'rouge';
  if (baseRevenue && baseRevenue > 0) {
    const ratio = margin / baseRevenue;
    if (ratio >= 0.55) return 'vert';
    if (ratio >= 0.35) return 'jaune';
    return 'rouge';
  }
  return 'vert';
}

export function getApproachTier(approachPct: number): ThresholdTier {
  if (approachPct <= 20) return 'vert';
  if (approachPct <= 30) return 'jaune';
  return 'rouge';
}

export function getResteTier(reste: number, margeNette: number): ThresholdTier {
  if (reste < 0) return 'rouge';
  if (reste === 0) return margeNette > 0 ? 'jaune' : 'rouge';
  if (margeNette > 0 && reste < margeNette * 0.25) return 'jaune';
  return 'vert';
}

export interface RideNoteResult {
  note: number | null; // 0..10
  tier: ThresholdTier;
  criteriaCount: number;
  scoreApproche: number | null;
  scoreHoraire: number | null;
  scoreKm: number | null;
}

function clampScore(val: number): number {
  return Math.max(0, Math.min(10, val));
}

export function computeRideAverageNote(params: {
  approachPct: number | null | undefined;
  hourlyRate: number | null | undefined;
  kmRate: number | null | undefined;
  settings: DriverSettings;
}): RideNoteResult {
  const { approachPct, hourlyRate, kmRate, settings } = params;
  const scores: number[] = [];

  let scoreApproche: number | null = null;
  if (approachPct != null && Number.isFinite(approachPct) && approachPct >= 0) {
    if (approachPct <= 20) {
      scoreApproche = clampScore(10 - (approachPct / 20) * 2);
    } else if (approachPct <= 30) {
      scoreApproche = clampScore(8 - ((approachPct - 20) / 10) * 3);
    } else {
      scoreApproche = clampScore(5 - ((approachPct - 30) / 30) * 5);
    }
    scores.push(scoreApproche);
  }

  let scoreHoraire: number | null = null;
  if (hourlyRate != null && Number.isFinite(hourlyRate) && hourlyRate > 0) {
    const target = Math.max(1, settings.seuilRentabilite || 28);
    const low = target * 0.7;
    if (hourlyRate >= target) {
      scoreHoraire = clampScore(8 + Math.min(2, ((hourlyRate - target) / Math.max(5, target * 0.4)) * 2));
    } else if (hourlyRate >= low) {
      scoreHoraire = clampScore(5 + ((hourlyRate - low) / Math.max(1, target - low)) * 3);
    } else {
      scoreHoraire = clampScore((hourlyRate / Math.max(1, low)) * 5);
    }
    scores.push(scoreHoraire);
  }

  let scoreKm: number | null = null;
  if (kmRate != null && Number.isFinite(kmRate) && kmRate > 0) {
    const green = Math.max(0.2, settings.seuilVert || 1.6);
    const red = Math.max(0.1, Math.min(green - 0.05, settings.seuilRouge || 1.0));
    if (kmRate >= green) {
      scoreKm = clampScore(8 + Math.min(2, ((kmRate - green) / Math.max(0.3, green * 0.5)) * 2));
    } else if (kmRate >= red) {
      scoreKm = clampScore(5 + ((kmRate - red) / Math.max(0.05, green - red)) * 3);
    } else {
      scoreKm = clampScore((kmRate / red) * 5);
    }
    scores.push(scoreKm);
  }

  if (scores.length === 0) {
    return {
      note: null,
      tier: 'jaune',
      criteriaCount: 0,
      scoreApproche,
      scoreHoraire,
      scoreKm,
    };
  }

  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const note = Math.round(avg * 10) / 10;
  const tier: ThresholdTier = note >= 7.5 ? 'vert' : note >= 5 ? 'jaune' : 'rouge';

  return {
    note,
    tier,
    criteriaCount: scores.length,
    scoreApproche,
    scoreHoraire,
    scoreKm,
  };
}

export type TrafficRiskLevel = 'fluide' | 'bouchons_moderes' | 'bouchons_forts' | 'inconnu';

export interface TrafficRiskResult {
  hasComparison: boolean;
  platformMin: number;
  realMin: number | null;
  deltaMin: number;
  deltaPct: number;
  thresholdPct: number;
  level: TrafficRiskLevel;
  isRisk: boolean;
  realEuroHeure: number | null;
}

export function evaluateTrafficRisk(params: {
  platformMin: number | null | undefined;
  realMin: number | null | undefined;
  prix?: number | null;
  settings: DriverSettings;
}): TrafficRiskResult {
  const platformMin = Number(params.platformMin || 0);
  const rawReal = params.realMin != null ? Number(params.realMin) : NaN;
  const thresholdPct = Math.max(5, Math.min(100, Number(params.settings.seuilAlerteBouchonsPct ?? 15)));
  const active = params.settings.alerteBouchonsActive !== false;

  if (!(platformMin > 0) || !Number.isFinite(rawReal) || !(rawReal > 0)) {
    return {
      hasComparison: false,
      platformMin: platformMin > 0 ? platformMin : 0,
      realMin: null,
      deltaMin: 0,
      deltaPct: 0,
      thresholdPct,
      level: 'inconnu',
      isRisk: false,
      realEuroHeure: null,
    };
  }

  const deltaMin = rawReal - platformMin;
  const deltaPct = (deltaMin / platformMin) * 100;
  const strongThresholdPct = Math.max(thresholdPct + 15, thresholdPct * 2);

  let level: TrafficRiskLevel = 'fluide';
  if (active) {
    if (deltaPct >= strongThresholdPct) {
      level = 'bouchons_forts';
    } else if (deltaPct >= thresholdPct) {
      level = 'bouchons_moderes';
    }
  }

  const prix = params.prix != null ? Number(params.prix) : 0;
  const realEuroHeure = prix > 0 ? prix / (rawReal / 60) : null;

  return {
    hasComparison: true,
    platformMin,
    realMin: rawReal,
    deltaMin,
    deltaPct,
    thresholdPct,
    level,
    isRisk: level === 'bouchons_moderes' || level === 'bouchons_forts',
    realEuroHeure,
  };
}

