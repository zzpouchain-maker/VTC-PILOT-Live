import { DeductibleTvaEntry, FiscalStatus } from '../types/vtc';

export const TVA_RATE_OPTIONS = [0, 5.5, 10, 20];
export const MICRO_TVA_BASE_THRESHOLD = 37500;
export const MICRO_TVA_MAJORATED_THRESHOLD = 41250;

export function isMicroFiscalStatus(statut: FiscalStatus): boolean {
  return statut === 'Auto Entrepreneur' || statut === 'Micro-entreprise';
}

export interface TvaRecoveryEligibility {
  canRecover: boolean;
  status: 'societe_ok' | 'tva_off' | 'micro_franchise' | 'micro_base' | 'micro_maj';
  shortLabel: string;
  explanation: string;
}

export function evaluateTvaRecoveryEligibility(
  statutFiscal: FiscalStatus,
  tvaApplicable: boolean,
  annualCa: number
): TvaRecoveryEligibility {
  const isMicro = isMicroFiscalStatus(statutFiscal);

  if (!tvaApplicable) {
    return {
      canRecover: false,
      status: 'tva_off',
      shortLabel: 'TVA non applicable',
      explanation: 'Option TVA désactivée dans vos Réglages : la TVA sur vos achats n’est pas récupérable.',
    };
  }

  if (!isMicro) {
    return {
      canRecover: true,
      status: 'societe_ok',
      shortLabel: 'TVA récupérable active',
      explanation: `Statut ${statutFiscal} avec TVA active : la TVA déductible est déduite de votre TVA collectée.`,
    };
  }

  if (annualCa >= MICRO_TVA_MAJORATED_THRESHOLD) {
    return {
      canRecover: true,
      status: 'micro_maj',
      shortLabel: 'Récupérable (seuil majoré dépassé)',
      explanation:
        'Seuil majoré (41 250 €) dépassé : en micro-entreprise vous devenez redevable de la TVA et pouvez récupérer la TVA sur vos frais professionnels (à confirmer avec votre expert-comptable).',
    };
  }

  if (annualCa >= MICRO_TVA_BASE_THRESHOLD) {
    return {
      canRecover: false,
      status: 'micro_base',
      shortLabel: 'Non récupérable avant passage TVA',
      explanation:
        'Seuil de base (37 500 €) atteint : en micro-entreprise, la TVA n’est récupérable qu’à partir du moment où vous êtes effectivement redevable de la TVA (1er janvier suivant, dépassement des 41 250 €, ou option volontaire).',
    };
  }

  return {
    canRecover: false,
    status: 'micro_franchise',
    shortLabel: 'Non récupérable (micro-entreprise)',
    explanation:
      'En franchise en base de TVA (sous 37 500 €), la TVA n’est pas récupérable. Elle le devient uniquement après dépassement du seuil (41 250 € immédiatement / 37 500 € l’année suivante) ou sur option volontaire.',
  };
}

function parseYmd(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const ymd = trimmed.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function monthKeyOf(year: number, monthZeroIdx: number): number {
  return year * 12 + monthZeroIdx;
}

export function roundEuro2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function generateTvaEntryId(): string {
  return `tva-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function findDeductibleForExpense(
  entries: DeductibleTvaEntry[] | undefined,
  expenseId?: string | null
): DeductibleTvaEntry | undefined {
  if (!entries || !expenseId) return undefined;
  return entries.find((e) => e.linkedExpenseId === expenseId);
}

/**
 * Computes total deductible VAT for a given calendar month (0-indexed month).
 * - Recurring fixed entries ('fixe') roll forward each month from their effective date,
 *   keeping the latest version per normalized label (matching FinancesPage fixed charge logic).
 * - Non-recurring entries ('ponctuelle' and standalone 'entretien') count strictly in their invoice month.
 */
export function computeMonthlyDeductibleTva(
  entries: DeductibleTvaEntry[] | undefined,
  year: number,
  month: number
): {
  total: number;
  fixes: number;
  ponctuelles: number;
  entretien: number;
  count: number;
} {
  if (!entries || entries.length === 0) {
    return { total: 0, fixes: 0, ponctuelles: 0, entretien: 0, count: 0 };
  }

  const targetMonthKey = monthKeyOf(year, month);
  const latestFixeByKey = new Map<string, { entry: DeductibleTvaEntry; dateMs: number }>();

  let ponctuelles = 0;
  let entretien = 0;
  let count = 0;

  for (const entry of entries) {
    const tva = Math.max(0, Number(entry.montantTva || 0));
    if (tva <= 0) continue;

    const d = parseYmd(entry.date);
    if (!d) continue;
    const entryMonthKey = monthKeyOf(d.getFullYear(), d.getMonth());

    if (entry.sourceType === 'fixe') {
      if (entryMonthKey > targetMonthKey) continue;
      const key = normalizeKey(entry.label || entry.id);
      const prev = latestFixeByKey.get(key);
      if (!prev || d.getTime() >= prev.dateMs) {
        latestFixeByKey.set(key, { entry, dateMs: d.getTime() });
      }
      continue;
    }

    if (entryMonthKey !== targetMonthKey) continue;
    if (entry.sourceType === 'entretien') entretien += tva;
    else ponctuelles += tva;
    count += 1;
  }

  let fixes = 0;
  for (const { entry } of latestFixeByKey.values()) {
    fixes += Math.max(0, Number(entry.montantTva || 0));
    count += 1;
  }

  return {
    total: roundEuro2(fixes + ponctuelles + entretien),
    fixes: roundEuro2(fixes),
    ponctuelles: roundEuro2(ponctuelles),
    entretien: roundEuro2(entretien),
    count,
  };
}

/**
 * Computes deductible VAT for a CA3 declaration period (either a month/quarter range,
 * or strictly after a reset declaration date).
 */
export function computePeriodDeductibleTva(
  entries: DeductibleTvaEntry[] | undefined,
  opts: {
    year: number;
    startMonth: number;
    endMonth: number;
    afterDate?: Date | null;
  }
): { total: number; count: number } {
  if (!entries || entries.length === 0) return { total: 0, count: 0 };

  if (opts.afterDate) {
    const afterDayKey =
      opts.afterDate.getFullYear() * 10000 +
      (opts.afterDate.getMonth() + 1) * 100 +
      opts.afterDate.getDate();

    let total = 0;
    let count = 0;
    for (const entry of entries) {
      const tva = Math.max(0, Number(entry.montantTva || 0));
      if (tva <= 0) continue;
      const d = parseYmd(entry.date);
      if (!d) continue;
      const entryDayKey =
        d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
      if (entryDayKey > afterDayKey) {
        total += tva;
        count += 1;
      }
    }
    return { total: roundEuro2(total), count };
  }

  let total = 0;
  let count = 0;
  for (let m = opts.startMonth; m <= opts.endMonth; m++) {
    const res = computeMonthlyDeductibleTva(entries, opts.year, m);
    total += res.total;
    count += res.count;
  }
  return { total: roundEuro2(total), count };
}
