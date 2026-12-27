import {
  MaintenanceCategory,
  MaintenanceExpenseTarget,
  MaintenanceItem,
  VehicleMaintenanceState,
} from '../types/vtc';

export interface RideKmRow {
  kilometres: number | null;
  date_course: string | null;
  created_at?: string | null;
}

export const DEFAULT_MAINTENANCE_ITEMS: MaintenanceItem[] = [
  {
    id: 'vidange-revision',
    label: 'Vidange & révision',
    category: 'revision',
    intervalKm: 15000,
    lastDoneKm: null,
    intervalMonths: 12,
    lastDoneDate: null,
  },
  {
    id: 'pneus',
    label: 'Pneus (avant / arrière)',
    category: 'pneus',
    intervalKm: 40000,
    lastDoneKm: null,
    intervalMonths: null,
    lastDoneDate: null,
  },
  {
    id: 'freins',
    label: 'Plaquettes de frein',
    category: 'freins',
    intervalKm: 35000,
    lastDoneKm: null,
    intervalMonths: null,
    lastDoneDate: null,
  },
  {
    id: 'controle-technique',
    label: 'Contrôle technique VTC',
    category: 'controle_technique',
    intervalKm: null,
    lastDoneKm: null,
    intervalMonths: 12,
    lastDoneDate: null,
  },
  {
    id: 'assurance',
    label: 'Assurance VTC / RC Pro',
    category: 'assurance',
    intervalKm: null,
    lastDoneKm: null,
    intervalMonths: 12,
    lastDoneDate: null,
  },
  {
    id: 'carte-pro',
    label: 'Visite médicale / Carte pro',
    category: 'carte_pro',
    intervalKm: null,
    lastDoneKm: null,
    intervalMonths: 60,
    lastDoneDate: null,
  },
];

export const MAINTENANCE_CATEGORY_LABELS: Record<MaintenanceCategory, string> = {
  revision: 'Révision',
  pneus: 'Pneus',
  freins: 'Freins',
  reparation: 'Réparation diverse',
  controle_technique: 'Contrôle technique',
  assurance: 'Assurance',
  carte_pro: 'Administratif',
  nettoyage: 'Nettoyage',
  autre: 'Autre',
};

export function getDefaultExpenseTargetForCategory(
  category: MaintenanceCategory
): MaintenanceExpenseTarget {
  if (category === 'assurance') return 'fixe';
  return 'ponctuelle';
}

export function normalizeMaintenanceState(
  raw?: VehicleMaintenanceState | null
): VehicleMaintenanceState {
  if (raw && Array.isArray(raw.items)) {
    return {
      odometreKm:
        typeof raw.odometreKm === 'number' && Number.isFinite(raw.odometreKm) ? raw.odometreKm : 0,
      odometreUpdatedAtIso: raw.odometreUpdatedAtIso ?? null,
      items: raw.items,
      historique: Array.isArray(raw.historique) ? raw.historique : [],
    };
  }
  return {
    odometreKm: 0,
    odometreUpdatedAtIso: null,
    items: DEFAULT_MAINTENANCE_ITEMS,
    historique: [],
  };
}

export type ItemStatusLevel = 'crit' | 'warn' | 'ok' | 'unset';

export interface EvaluatedMaintenanceItem {
  item: MaintenanceItem;
  level: ItemStatusLevel;
  progressPct: number;
  remainingKm: number | null;
  nextKm: number | null;
  remainingDays: number | null;
  nextDate: Date | null;
  statusLabel: string;
}

export function parseLocalMaintenanceDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function addMonths(date: Date, months: number): Date {
  const out = new Date(date.getTime());
  out.setMonth(out.getMonth() + months);
  return out;
}

export function formatMaintenanceDateFr(dateOrIso: Date | string): string {
  const d = typeof dateOrIso === 'string' ? parseLocalMaintenanceDate(dateOrIso) : dateOrIso;
  if (!d) return '';
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function isRideAfterTimestamp(row: RideKmRow, since: Date): boolean {
  const courseDate = parseLocalMaintenanceDate(row.date_course);
  if (!courseDate) return false;
  const courseDayKey =
    courseDate.getFullYear() * 10000 + (courseDate.getMonth() + 1) * 100 + courseDate.getDate();
  const sinceDayKey =
    since.getFullYear() * 10000 + (since.getMonth() + 1) * 100 + since.getDate();

  if (courseDayKey > sinceDayKey) return true;
  if (courseDayKey < sinceDayKey) return false;

  if (row.created_at) {
    const created = new Date(row.created_at);
    if (!Number.isNaN(created.getTime())) {
      return created.getTime() > since.getTime();
    }
  }
  return courseDate.getTime() > since.getTime();
}

export function computeOdometerInfo(
  rideRows: RideKmRow[],
  state: VehicleMaintenanceState
): {
  hasOdometer: boolean;
  estimatedOdometer: number;
  kmSinceUpdate: number;
  updatedAt: Date | null;
  totalAppKm: number;
} {
  const totalAppKm = rideRows.reduce((sum, r) => sum + Math.max(0, Number(r.kilometres || 0)), 0);
  const updatedAt = state.odometreUpdatedAtIso ? new Date(state.odometreUpdatedAtIso) : null;
  const hasUpdatedAt = updatedAt !== null && !Number.isNaN(updatedAt.getTime());

  if (state.odometreKm > 0 && hasUpdatedAt && updatedAt) {
    const kmSinceUpdate = rideRows.reduce((sum, r) => {
      if (!isRideAfterTimestamp(r, updatedAt)) return sum;
      return sum + Math.max(0, Number(r.kilometres || 0));
    }, 0);
    return {
      hasOdometer: true,
      estimatedOdometer: state.odometreKm + kmSinceUpdate,
      kmSinceUpdate,
      updatedAt,
      totalAppKm,
    };
  }

  return {
    hasOdometer: state.odometreKm > 0 || totalAppKm > 0,
    estimatedOdometer: state.odometreKm > 0 ? state.odometreKm : totalAppKm,
    kmSinceUpdate: 0,
    updatedAt: null,
    totalAppKm,
  };
}

/**
 * Updates the vehicle's base odometer when a fuel fill-up or maintenance invoice
 * includes a mileage reading:
 * - Always sets the odometer if none was recorded yet or when correcting the active reading.
 * - Advances whenever the new reading is >= the current estimated odometer.
 * - Never rewinds a newer odometer when logging a strictly older backdated receipt.
 */
export function syncOdometerWithReading(
  state: VehicleMaintenanceState,
  readingKm: number | null | undefined,
  currentEstimatedOdometer: number,
  readingDateYmd?: string | null,
  forceUpdate = false
): { state: VehicleMaintenanceState; updated: boolean } {
  if (typeof readingKm !== 'number' || !Number.isFinite(readingKm) || readingKm <= 0) {
    return { state, updated: false };
  }

  const roundedKm = Math.round(readingKm);
  const currentMax = Math.max(state.odometreKm || 0, Math.round(currentEstimatedOdometer || 0));

  let isDateAtLeastAsRecent = false;
  if (readingDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(readingDateYmd)) {
    const updatedDate = state.odometreUpdatedAtIso ? new Date(state.odometreUpdatedAtIso) : null;
    if (!updatedDate || Number.isNaN(updatedDate.getTime())) {
      isDateAtLeastAsRecent = true;
    } else {
      const updatedYmd = `${updatedDate.getFullYear()}-${String(updatedDate.getMonth() + 1).padStart(2, '0')}-${String(updatedDate.getDate()).padStart(2, '0')}`;
      isDateAtLeastAsRecent = readingDateYmd >= updatedYmd;
    }
  }

  const shouldUpdate =
    forceUpdate ||
    !state.odometreKm ||
    state.odometreKm <= 0 ||
    roundedKm >= currentMax ||
    (isDateAtLeastAsRecent && roundedKm !== state.odometreKm);

  if (!shouldUpdate) {
    return { state, updated: false };
  }

  return {
    state: {
      ...state,
      odometreKm: roundedKm,
      odometreUpdatedAtIso: new Date().toISOString(),
    },
    updated: true,
  };
}

export function evaluateMaintenanceItem(
  item: MaintenanceItem,
  estimatedOdometer: number,
  hasOdometer: boolean
): EvaluatedMaintenanceItem {
  const now = new Date();
  now.setHours(12, 0, 0, 0);

  let nextKm: number | null = null;
  let remainingKm: number | null = null;
  let kmPct = 0;
  let kmLevel: Exclude<ItemStatusLevel, 'unset'> | null = null;

  if (
    item.intervalKm &&
    item.intervalKm > 0 &&
    typeof item.lastDoneKm === 'number' &&
    hasOdometer
  ) {
    nextKm = item.lastDoneKm + item.intervalKm;
    remainingKm = Math.round(nextKm - estimatedOdometer);
    const consumedKm = Math.max(0, estimatedOdometer - item.lastDoneKm);
    kmPct = (consumedKm / item.intervalKm) * 100;
    const warnThresholdKm = Math.min(2000, Math.round(item.intervalKm * 0.15));
    if (remainingKm <= 0) kmLevel = 'crit';
    else if (remainingKm <= warnThresholdKm) kmLevel = 'warn';
    else kmLevel = 'ok';
  }

  let nextDate: Date | null = null;
  let remainingDays: number | null = null;
  let datePct = 0;
  let dateLevel: Exclude<ItemStatusLevel, 'unset'> | null = null;

  if (item.intervalMonths && item.intervalMonths > 0 && item.lastDoneDate) {
    const last = parseLocalMaintenanceDate(item.lastDoneDate);
    if (last) {
      nextDate = addMonths(last, item.intervalMonths);
      remainingDays = Math.round((nextDate.getTime() - now.getTime()) / 86400000);
      const totalSpanMs = Math.max(1, nextDate.getTime() - last.getTime());
      const elapsedMs = Math.max(0, now.getTime() - last.getTime());
      datePct = (elapsedMs / totalSpanMs) * 100;
      if (remainingDays <= 0) dateLevel = 'crit';
      else if (remainingDays <= 30) dateLevel = 'warn';
      else dateLevel = 'ok';
    }
  }

  const levels = [kmLevel, dateLevel].filter(
    (l): l is Exclude<ItemStatusLevel, 'unset'> => l !== null
  );
  if (levels.length === 0) {
    return {
      item,
      level: 'unset',
      progressPct: 0,
      remainingKm: null,
      nextKm: null,
      remainingDays: null,
      nextDate: null,
      statusLabel: 'À configurer',
    };
  }

  let level: ItemStatusLevel = 'ok';
  if (levels.includes('crit')) level = 'crit';
  else if (levels.includes('warn')) level = 'warn';

  return {
    item,
    level,
    progressPct: Math.min(100, Math.max(0, Math.max(kmPct, datePct))),
    remainingKm,
    nextKm,
    remainingDays,
    nextDate,
    statusLabel: level === 'crit' ? 'Dépassé' : level === 'warn' ? 'Bientôt' : 'À jour',
  };
}

export function getMaintenanceLevelStyles(level: ItemStatusLevel): {
  badge: string;
  bar: string;
  text: string;
} {
  if (level === 'crit') {
    return {
      badge: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
      bar: 'bg-red-500',
      text: 'text-red-600 dark:text-red-400',
    };
  }
  if (level === 'warn') {
    return {
      badge: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
      bar: 'bg-amber-500',
      text: 'text-amber-600 dark:text-amber-400',
    };
  }
  if (level === 'ok') {
    return {
      badge: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
      bar: 'bg-emerald-500',
      text: 'text-emerald-600 dark:text-emerald-400',
    };
  }
  return {
    badge:
      'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400',
    bar: 'bg-slate-300 dark:bg-slate-700',
    text: 'text-slate-500 dark:text-slate-400',
  };
}

export function roundEuro(val: number): number {
  return Math.round(val * 100) / 100;
}

export function generateMaintenanceId(prefix = 'maint'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
