import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Fuel,
  Gauge,
  Info,
  Minus,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { formatEuro, formatNumber } from '../lib/format';
import { supabase } from '../lib/supabase';
import { ChargeFixe, DepensePonctuelle } from '../types/vtc';
import { FINANCES_UPDATED_EVENT } from './MonthlyGoalProjection';

interface RideRow {
  date_course: string;
  kilometres: number | null;
  ca: number;
  consommation: number | null;
  prix_carburant: number | null;
}

interface MonthlyCostRow {
  monthKey: string;
  year: number;
  month: number;
  label: string;
  shortLabel: string;
  km: number;
  fixes: number;
  autresPonctuelles: number;
  carburant: number;
  isFuelEstimated: boolean;
  totalCharges: number;
  caTotal: number;
  costPerKm: number | null;
  caPerKm: number | null;
  marginPerKm: number | null;
  isSelectedMonth: boolean;
}

interface RealCostPerKmCardProps {
  selectedMonth: Date;
  chargesFixes: ChargeFixe[];
  depensesPonctuelles: DepensePonctuelle[];
}

const FUEL_KEYWORD_RE =
  /\b(plein|carburant|gazole|gasoil|diesel|sp\s*95|sp\s*98|e\s*10|e\s*85|gpl|superethanol|superéthanol|essence|sans\s*plomb|station\s*service)\b/i;

function parseLocalDate(rawDate: string | undefined | null): Date | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function normalizeChargeKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveFixedTotalForMonth(fixes: ChargeFixe[], year: number, month: number): number {
  const groups = new Map<string, ChargeFixe[]>();
  for (const item of fixes) {
    const key = normalizeChargeKey(item.nom || '') || item.id;
    const arr = groups.get(key) || [];
    arr.push(item);
    groups.set(key, arr);
  }

  let total = 0;
  for (const groupItems of groups.values()) {
    const sorted = [...groupItems].sort((a, b) => {
      const da = parseLocalDate(a.date_charge)?.getTime() ?? 0;
      const db = parseLocalDate(b.date_charge)?.getTime() ?? 0;
      if (da !== db) return da - db;
      const ca = a.created_at ? new Date(a.created_at).getTime() : 0;
      const cb = b.created_at ? new Date(b.created_at).getTime() : 0;
      return ca - cb;
    });

    const eligible = sorted.filter((c) => {
      const d = parseLocalDate(c.date_charge);
      if (!d) return false;
      return d.getFullYear() < year || (d.getFullYear() === year && d.getMonth() <= month);
    });

    if (eligible.length > 0) {
      total += Number(eligible[eligible.length - 1].montant) || 0;
    }
  }
  return total;
}

function toMonthKey(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function formatEuroPerKm(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${formatNumber(value, 2)} €/km`;
}

function isFuelExpense(
  dep: DepensePonctuelle,
  linkedFuelExpenseIds: Set<string>
): boolean {
  if (dep.id && linkedFuelExpenseIds.has(dep.id)) return true;
  const label = (dep.libelle || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return FUEL_KEYWORD_RE.test(label);
}

export const RealCostPerKmCard: React.FC<RealCostPerKmCardProps> = ({
  selectedMonth,
  chargesFixes,
  depensesPonctuelles,
}) => {
  const { user } = useAuth();
  const { settings, updateSettings } = useDriverSettings();

  const windowMonths: 3 | 6 | 12 =
    settings.coutKmFenetreMois === 3 ||
    settings.coutKmFenetreMois === 6 ||
    settings.coutKmFenetreMois === 12
      ? settings.coutKmFenetreMois
      : 6;

  const [loadingRides, setLoadingRides] = useState(true);
  const [rides, setRides] = useState<RideRow[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const selYear = selectedMonth.getFullYear();
  const selMonth = selectedMonth.getMonth();

  const loadHistoryRides = useCallback(async () => {
    if (!user?.id) {
      setRides([]);
      setLoadingRides(false);
      return;
    }
    setLoadingRides(true);
    try {
      const pad = (n: number) => String(n).padStart(2, '0');
      const queryStart = new Date(selYear, selMonth - 11, -2);
      const queryEnd = new Date(selYear, selMonth + 1, 2);
      const startIso = `${queryStart.getFullYear()}-${pad(queryStart.getMonth() + 1)}-${pad(queryStart.getDate())}T00:00:00`;
      const endIso = `${queryEnd.getFullYear()}-${pad(queryEnd.getMonth() + 1)}-${pad(queryEnd.getDate())}T23:59:59`;

      const [platRes, privRes] = await Promise.all([
        supabase
          .from('courses')
          .select('date_course, kilometres, ca_brut, consommation, prix_carburant')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso),
        supabase
          .from('courses_prives')
          .select('date_course, kilometres, montant_ttc, consommation, prix_carburant')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso),
      ]);

      const merged: RideRow[] = [];
      for (const r of platRes.data || []) {
        merged.push({
          date_course: String(r.date_course || ''),
          kilometres: r.kilometres !== null && r.kilometres !== undefined ? Number(r.kilometres) : 0,
          ca: Number(r.ca_brut) || 0,
          consommation:
            r.consommation !== null && r.consommation !== undefined ? Number(r.consommation) : null,
          prix_carburant:
            r.prix_carburant !== null && r.prix_carburant !== undefined
              ? Number(r.prix_carburant)
              : null,
        });
      }
      for (const r of privRes.data || []) {
        merged.push({
          date_course: String(r.date_course || ''),
          kilometres: r.kilometres !== null && r.kilometres !== undefined ? Number(r.kilometres) : 0,
          ca: Number(r.montant_ttc) || 0,
          consommation:
            r.consommation !== null && r.consommation !== undefined ? Number(r.consommation) : null,
          prix_carburant:
            r.prix_carburant !== null && r.prix_carburant !== undefined
              ? Number(r.prix_carburant)
              : null,
        });
      }
      setRides(merged);
    } catch {
      setRides([]);
    } finally {
      setLoadingRides(false);
    }
  }, [user?.id, selYear, selMonth]);

  useEffect(() => {
    void loadHistoryRides();
  }, [loadHistoryRides, refreshTick]);

  useEffect(() => {
    const handleRefresh = () => setRefreshTick((t) => t + 1);
    window.addEventListener(COURSE_VALIDATED_EVENT, handleRefresh);
    window.addEventListener(FINANCES_UPDATED_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, handleRefresh);
      window.removeEventListener(FINANCES_UPDATED_EVENT, handleRefresh);
    };
  }, []);

  const linkedFuelExpenseIds = useMemo(() => {
    const ids = new Set<string>();
    for (const f of settings.pleinsCarburant || []) {
      if (f.linkedExpenseId) ids.add(f.linkedExpenseId);
    }
    return ids;
  }, [settings.pleinsCarburant]);

  const all12Months = useMemo<MonthlyCostRow[]>(() => {
    const ridesByMonth = new Map<string, { km: number; ca: number; estimatedFuel: number }>();
    const defaultConso = Number(settings.consommation) || 0;
    const defaultPrix = Number(settings.prixCarburant) || 0;

    for (const ride of rides) {
      const d = parseLocalDate(ride.date_course);
      if (!d) continue;
      const key = toMonthKey(d.getFullYear(), d.getMonth());
      const prev = ridesByMonth.get(key) || { km: 0, ca: 0, estimatedFuel: 0 };
      const km = Math.max(0, Number(ride.kilometres) || 0);
      const conso = ride.consommation && ride.consommation > 0 ? ride.consommation : defaultConso;
      const prix = ride.prix_carburant && ride.prix_carburant > 0 ? ride.prix_carburant : defaultPrix;
      const estFuel = (km * conso * prix) / 100;
      ridesByMonth.set(key, {
        km: prev.km + km,
        ca: prev.ca + (Number(ride.ca) || 0),
        estimatedFuel: prev.estimatedFuel + estFuel,
      });
    }

    const expensesByMonth = new Map<string, { fuel: number; other: number }>();
    for (const dep of depensesPonctuelles) {
      const d = parseLocalDate(dep.date_depense);
      if (!d) continue;
      const key = toMonthKey(d.getFullYear(), d.getMonth());
      const prev = expensesByMonth.get(key) || { fuel: 0, other: 0 };
      const amount = Math.max(0, Number(dep.montant) || 0);
      if (isFuelExpense(dep, linkedFuelExpenseIds)) {
        prev.fuel += amount;
      } else {
        prev.other += amount;
      }
      expensesByMonth.set(key, prev);
    }

    const rows: MonthlyCostRow[] = [];
    for (let offset = 11; offset >= 0; offset -= 1) {
      const d = new Date(selYear, selMonth - offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const monthKey = toMonthKey(y, m);
      const rideAgg = ridesByMonth.get(monthKey) || { km: 0, ca: 0, estimatedFuel: 0 };
      const expAgg = expensesByMonth.get(monthKey) || { fuel: 0, other: 0 };
      const fixes = resolveFixedTotalForMonth(chargesFixes, y, m);

      const hasRealFuel = expAgg.fuel > 0;
      const carburant = hasRealFuel ? expAgg.fuel : rideAgg.estimatedFuel;
      const isFuelEstimated = !hasRealFuel && rideAgg.estimatedFuel > 0;
      const totalCharges = fixes + expAgg.other + carburant;

      const costPerKm = rideAgg.km > 0 ? totalCharges / rideAgg.km : null;
      const caPerKm = rideAgg.km > 0 ? rideAgg.ca / rideAgg.km : null;
      const marginPerKm =
        costPerKm !== null && caPerKm !== null ? caPerKm - costPerKm : null;

      const rawLabel = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      const rawShort = d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');

      rows.push({
        monthKey,
        year: y,
        month: m,
        label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1),
        shortLabel: rawShort.charAt(0).toUpperCase() + rawShort.slice(1),
        km: rideAgg.km,
        fixes,
        autresPonctuelles: expAgg.other,
        carburant,
        isFuelEstimated,
        totalCharges,
        caTotal: rideAgg.ca,
        costPerKm,
        caPerKm,
        marginPerKm,
        isSelectedMonth: offset === 0,
      });
    }

    return rows;
  }, [
    rides,
    depensesPonctuelles,
    chargesFixes,
    linkedFuelExpenseIds,
    selYear,
    selMonth,
    settings.consommation,
    settings.prixCarburant,
  ]);

  const windowRows = useMemo(
    () => all12Months.slice(all12Months.length - windowMonths),
    [all12Months, windowMonths]
  );

  const summary = useMemo(() => {
    const activeRows = windowRows.filter((r) => r.km > 0);
    const totalKm = activeRows.reduce((s, r) => s + r.km, 0);
    const totalFixes = activeRows.reduce((s, r) => s + r.fixes, 0);
    const totalAutres = activeRows.reduce((s, r) => s + r.autresPonctuelles, 0);
    const totalCarb = activeRows.reduce((s, r) => s + r.carburant, 0);
    const totalCharges = totalFixes + totalAutres + totalCarb;
    const totalCa = activeRows.reduce((s, r) => s + r.caTotal, 0);

    const avgCostPerKm = totalKm > 0 ? totalCharges / totalKm : null;
    const avgCaPerKm = totalKm > 0 ? totalCa / totalKm : null;
    const avgMarginPerKm =
      avgCostPerKm !== null && avgCaPerKm !== null ? avgCaPerKm - avgCostPerKm : null;

    const currentRow = all12Months[all12Months.length - 1];
    const prevRow = all12Months[all12Months.length - 2];

    const deltaVsPrev =
      currentRow?.costPerKm !== null &&
      currentRow?.costPerKm !== undefined &&
      prevRow?.costPerKm !== null &&
      prevRow?.costPerKm !== undefined
        ? currentRow.costPerKm - prevRow.costPerKm
        : null;

    const maxBarValue = Math.max(
      avgCostPerKm ?? 0,
      ...windowRows.map((r) => r.costPerKm ?? 0),
      0.5
    );

    const visibleHistoryRows = [...windowRows]
      .filter((r) => r.km > 0 || r.totalCharges > 0)
      .reverse();

    return {
      activeMonthsCount: activeRows.length,
      totalKm,
      totalFixes,
      totalAutres,
      totalCarb,
      totalCharges,
      avgCostPerKm,
      avgCaPerKm,
      avgMarginPerKm,
      fixesPerKm: totalKm > 0 ? totalFixes / totalKm : 0,
      autresPerKm: totalKm > 0 ? totalAutres / totalKm : 0,
      carbPerKm: totalKm > 0 ? totalCarb / totalKm : 0,
      currentRow,
      deltaVsPrev,
      maxBarValue,
      visibleHistoryRows,
    };
  }, [windowRows, all12Months]);

  // Persist rolling average in DriverSettings so SettingsPage can warn if seuilRouge < real cost/km
  useEffect(() => {
    if (loadingRides) return;
    const now = new Date();
    const isViewingCurrentMonth =
      selYear === now.getFullYear() && selMonth === now.getMonth();
    if (!isViewingCurrentMonth) return;

    const nextRounded =
      summary.avgCostPerKm !== null && Number.isFinite(summary.avgCostPerKm)
        ? Math.round(summary.avgCostPerKm * 1000) / 1000
        : null;
    const prevStored =
      typeof settings.coutKmMoyenActuel === 'number'
        ? settings.coutKmMoyenActuel
        : null;

    const changed =
      (nextRounded === null && prevStored !== null) ||
      (nextRounded !== null && prevStored === null) ||
      (nextRounded !== null &&
        prevStored !== null &&
        Math.abs(nextRounded - prevStored) >= 0.001);

    if (changed) {
      updateSettings({
        coutKmMoyenActuel: nextRounded,
        coutKmMoyenUpdatedAtIso: new Date().toISOString(),
      });
    }
  }, [
    loadingRides,
    selYear,
    selMonth,
    summary.avgCostPerKm,
    settings.coutKmMoyenActuel,
    updateSettings,
  ]);

  const handleWindowChange = (nextWindow: 3 | 6 | 12) => {
    if (nextWindow === windowMonths) return;
    updateSettings({ coutKmFenetreMois: nextWindow });
  };

  const seuilRougeAlert =
    summary.avgCostPerKm !== null &&
    settings.seuilRouge > 0 &&
    settings.seuilRouge < summary.avgCostPerKm;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Gauge className="h-5 w-5 text-emerald-500 shrink-0" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Coût de revient réel au km
            </h2>
            <span className="inline-flex items-center rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Ajusté auto
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Moyenne pondérée par les km parcourus : s&apos;adapte chaque mois à vos charges fixes, réparations et pleins réels.
          </p>
        </div>

        <div
          role="group"
          aria-label="Fenêtre de calcul"
          className="inline-flex shrink-0 self-start sm:self-auto rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70 p-1 gap-1"
        >
          {([3, 6, 12] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => handleWindowChange(m)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                windowMonths === m
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              {m} mois
            </button>
          ))}
        </div>
      </div>

      {loadingRides ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : summary.totalKm <= 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-5 text-center">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            Pas encore de kilomètres enregistrés sur les {windowMonths} derniers mois.
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ajoutez vos courses (ou importez un CSV), vos charges fixes et vos pleins pour voir votre coût réel au km évoluer automatiquement.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-500/10 p-4">
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                Coût moyen ({windowMonths} mois)
              </p>
              <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
                {formatEuroPerKm(summary.avgCostPerKm)}
              </p>
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                {formatNumber(summary.fixesPerKm, 2)} fixes ·{' '}
                {formatNumber(summary.autresPerKm, 2)} rép. ·{' '}
                {formatNumber(summary.carbPerKm, 2)} carb.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
              <div className="flex items-center justify-between gap-1">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {summary.currentRow?.shortLabel || 'Mois'}
                </p>
                {summary.currentRow && summary.currentRow.km > 0 && (
                  <span
                    className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                      summary.currentRow.isFuelEstimated
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <Fuel className="h-2.5 w-2.5" />
                    {summary.currentRow.isFuelEstimated ? 'Estimé' : 'Réel'}
                  </span>
                )}
              </div>
              <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
                {formatEuroPerKm(summary.currentRow?.costPerKm ?? null)}
              </p>
              <p className="mt-1 text-[11px] flex items-center gap-1">
                {summary.deltaVsPrev === null ? (
                  <span className="text-slate-500 dark:text-slate-400">
                    {formatNumber(summary.currentRow?.km || 0, 0)} km ce mois
                  </span>
                ) : summary.deltaVsPrev > 0.005 ? (
                  <span className="inline-flex items-center gap-0.5 font-medium text-rose-600 dark:text-rose-400">
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    +{formatNumber(summary.deltaVsPrev, 2)} € vs M-1
                  </span>
                ) : summary.deltaVsPrev < -0.005 ? (
                  <span className="inline-flex items-center gap-0.5 font-medium text-emerald-600 dark:text-emerald-400">
                    <ArrowDownRight className="h-3.5 w-3.5" />
                    {formatNumber(summary.deltaVsPrev, 2)} € vs M-1
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 font-medium text-slate-500 dark:text-slate-400">
                    <Minus className="h-3 w-3" />
                    Stable vs M-1
                  </span>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                CA moyen ({windowMonths} mois)
              </p>
              <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
                {formatEuroPerKm(summary.avgCaPerKm)}
              </p>
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                Sur {formatNumber(summary.totalKm, 0)} km ({summary.activeMonthsCount} mois)
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Marge avant impôts
              </p>
              <p
                className={`mt-1.5 font-mono-nums text-2xl font-bold ${
                  (summary.avgMarginPerKm ?? 0) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatEuroPerKm(summary.avgMarginPerKm)}
              </p>
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                CA/km − Coût réel/km
              </p>
            </div>
          </div>

          {seuilRougeAlert && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              <Wrench className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <p className="leading-snug">
                Votre <strong>Seuil Rouge ({formatNumber(settings.seuilRouge, 2)} €/km)</strong> est inférieur à votre coût de revient réel moyen ({formatEuroPerKm(summary.avgCostPerKm)}). Pensez à le relever dans Réglages.
              </p>
            </div>
          )}

          {/* Monthly bar chart with dashed rolling average line */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Évolution mensuelle (€/km)
              </span>
              {summary.avgCostPerKm !== null && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <span className="inline-block w-4 border-t-2 border-dashed border-emerald-500" />
                  Moy. {formatEuroPerKm(summary.avgCostPerKm)}
                </span>
              )}
            </div>

            <div className="relative h-36 pt-5 pb-1">
              {summary.avgCostPerKm !== null && (
                <div
                  className="pointer-events-none absolute left-0 right-0 border-t-2 border-dashed border-emerald-500/70 z-10"
                  style={{
                    bottom: `${Math.min(
                      92,
                      Math.max(8, (summary.avgCostPerKm / summary.maxBarValue) * 85)
                    )}%`,
                  }}
                />
              )}
              <div className="grid h-full items-end gap-1.5 sm:gap-2" style={{ gridTemplateColumns: `repeat(${windowRows.length}, minmax(0, 1fr))` }}>
                {windowRows.map((row) => {
                  const pct =
                    row.costPerKm !== null
                      ? Math.min(100, Math.max(8, (row.costPerKm / summary.maxBarValue) * 88))
                      : 0;
                  const aboveAvg =
                    row.costPerKm !== null &&
                    summary.avgCostPerKm !== null &&
                    row.costPerKm > summary.avgCostPerKm * 1.05;

                  return (
                    <div
                      key={row.monthKey}
                      className="flex flex-col items-center justify-end h-full min-w-0 group"
                      title={`${row.label} : ${row.costPerKm !== null ? formatEuroPerKm(row.costPerKm) : 'aucun km'} (${formatEuro(row.totalCharges)} / ${formatNumber(row.km, 0)} km)`}
                    >
                      {row.costPerKm !== null && (
                        <span className="font-mono-nums text-[9px] sm:text-[10px] font-semibold text-slate-600 dark:text-slate-300 mb-1 truncate max-w-full">
                          {formatNumber(row.costPerKm, 2)}
                        </span>
                      )}
                      <div className="w-full max-w-[36px] flex-1 flex items-end">
                        {row.costPerKm !== null ? (
                          <div
                            className={`w-full rounded-t-md transition-all duration-300 ${
                              row.isSelectedMonth
                                ? aboveAvg
                                  ? 'bg-rose-500'
                                  : 'bg-emerald-500'
                                : aboveAvg
                                  ? 'bg-amber-500/75 group-hover:bg-amber-500'
                                  : 'bg-sky-500/70 group-hover:bg-sky-500'
                            }`}
                            style={{ height: `${pct}%` }}
                          />
                        ) : (
                          <div className="w-full h-1 rounded bg-slate-200 dark:bg-slate-800" />
                        )}
                      </div>
                      <span
                        className={`mt-1.5 text-[10px] truncate max-w-full ${
                          row.isSelectedMonth
                            ? 'font-bold text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {row.shortLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Monthly breakdown table */}
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Mois</th>
                  <th className="py-2 px-2 text-right">Km</th>
                  <th className="py-2 px-2 text-right">Fixes</th>
                  <th className="py-2 px-2 text-right">Ponct. &amp; rép.</th>
                  <th className="py-2 px-2 text-right">Carburant</th>
                  <th className="py-2 px-2 text-right">Total</th>
                  <th className="py-2 px-2 text-right">€/km</th>
                  <th className="py-2 pl-2 text-right">vs Moy.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {summary.visibleHistoryRows.map((row) => {
                  const diffAvg =
                    row.costPerKm !== null && summary.avgCostPerKm !== null
                      ? row.costPerKm - summary.avgCostPerKm
                      : null;

                  return (
                    <tr
                      key={row.monthKey}
                      className={
                        row.isSelectedMonth
                          ? 'bg-emerald-500/5 dark:bg-emerald-500/10'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                      }
                    >
                      <td className="py-2.5 pr-3 font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap">
                        {row.label}
                        {row.isFuelEstimated && (
                          <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                            Carb. estimé
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums text-slate-600 dark:text-slate-300">
                        {row.km > 0 ? formatNumber(row.km, 0) : '—'}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums text-slate-600 dark:text-slate-300">
                        {formatEuro(row.fixes)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums text-slate-600 dark:text-slate-300">
                        {formatEuro(row.autresPonctuelles)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums text-slate-600 dark:text-slate-300">
                        {formatEuro(row.carburant)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums font-semibold text-slate-900 dark:text-white">
                        {formatEuro(row.totalCharges)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono-nums font-bold text-slate-900 dark:text-white">
                        {row.costPerKm !== null ? `${formatNumber(row.costPerKm, 2)} €` : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono-nums font-semibold whitespace-nowrap">
                        {diffAvg === null ? (
                          <span className="text-slate-400">—</span>
                        ) : diffAvg > 0.005 ? (
                          <span className="text-rose-600 dark:text-rose-400">
                            +{formatNumber(diffAvg, 2)} €
                          </span>
                        ) : diffAvg < -0.005 ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {formatNumber(diffAvg, 2)} €
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">0,00 €</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
            <span>
              Hors TVA collectée — s&apos;ajuste automatiquement à chaque nouveau plein, réparation, charge fixe ou course ajoutée. Si un plein réel est enregistré sur un mois, il remplace l&apos;estimation carburant pour éviter tout double comptage.
            </span>
          </p>
        </>
      )}
    </section>
  );
};
