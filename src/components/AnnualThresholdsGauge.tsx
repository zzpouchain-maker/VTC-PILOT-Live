import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  ReceiptText,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { formatEuro, formatNumber } from '../lib/format';
import {
  getPlatformCommissionMap,
  resolvePlatformCommissionPct,
} from '../lib/platformRideCommission';
import {
  computePeriodDeductibleTva,
  evaluateTvaRecoveryEligibility,
  roundEuro2,
} from '../lib/tvaDeductible';
import { supabase } from '../lib/supabase';
import { CoursePlateforme, CoursePrivee } from '../types/vtc';
import { FINANCES_UPDATED_EVENT } from './MonthlyGoalProjection';

interface AnnualThresholdsGaugeProps {
  year: number;
  month?: number; // 0-indexed (0 = janv., 11 = déc.)
}

const TVA_BASE_THRESHOLD = 37500;
const TVA_MAJORATED_THRESHOLD = 41250;
const REFORM_2027_PREV_YEAR_LIMIT = 1_000_000;
const REFORM_2027_CURR_YEAR_LIMIT = 1_100_000;

const QUARTER_LABELS = [
  'T1 (janv. – mars)',
  'T2 (avr. – juin)',
  'T3 (juil. – sept.)',
  'T4 (oct. – déc.)',
];

function getMicroCapForYear(year: number): number {
  return year >= 2026 ? 83600 : 77700;
}

function parseLocalDate(rawDate?: string | null): Date | null {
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

function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function isRideAfterDeclaration(
  dateCourse: string | null | undefined,
  createdAt: string | null | undefined,
  declaredDate: Date
): boolean {
  const courseDate = parseLocalDate(dateCourse);
  if (!courseDate) return false;

  const courseDayKey =
    courseDate.getFullYear() * 10000 + (courseDate.getMonth() + 1) * 100 + courseDate.getDate();
  const declaredDayKey =
    declaredDate.getFullYear() * 10000 +
    (declaredDate.getMonth() + 1) * 100 +
    declaredDate.getDate();

  if (courseDayKey > declaredDayKey) return true;
  if (courseDayKey < declaredDayKey) return false;

  // Same calendar day: rely on creation timestamp when available so a reset
  // performed mid-day excludes earlier rides and counts subsequent ones.
  if (createdAt) {
    const createdDate = new Date(createdAt);
    if (!Number.isNaN(createdDate.getTime()) && isSameLocalDay(createdDate, declaredDate)) {
      return createdDate.getTime() > declaredDate.getTime();
    }
  }

  return courseDate.getTime() > declaredDate.getTime();
}

function formatDateFr(date: Date): string {
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatMonthYearFr(year: number, month: number): string {
  const label = new Date(year, month, 1).toLocaleDateString('fr-FR', {
    month: 'long',
    year: 'numeric',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function getDayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  return Math.max(1, Math.floor(diff / 86400000));
}

function getDaysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

function getAlertMeta(pct: number): {
  label: string;
  barClass: string;
  badgeClass: string;
  textClass: string;
  level: 'ok' | 'warn' | 'crit';
} {
  if (pct >= 100) {
    return {
      label: 'Seuil dépassé',
      barClass: 'bg-red-500',
      badgeClass: 'border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-400',
      textClass: 'text-red-600 dark:text-red-400',
      level: 'crit',
    };
  }
  if (pct >= 90) {
    return {
      label: 'Alerte ≥ 90 %',
      barClass: 'bg-red-500',
      badgeClass: 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400',
      textClass: 'text-red-600 dark:text-red-400',
      level: 'crit',
    };
  }
  if (pct >= 80) {
    return {
      label: 'Vigilance ≥ 80 %',
      barClass: 'bg-amber-500',
      badgeClass: 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400',
      textClass: 'text-amber-600 dark:text-amber-400',
      level: 'warn',
    };
  }
  return {
    label: 'Dans les clous',
    barClass: 'bg-emerald-500',
    badgeClass: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    level: 'ok',
  };
}

export const AnnualThresholdsGauge: React.FC<AnnualThresholdsGaugeProps> = ({ year, month }) => {
  const { user } = useAuth();
  const { settings, updateSettings, getCommissionForPlatform } = useDriverSettings();

  const [loading, setLoading] = useState(true);
  const [platCourses, setPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const isMicro =
    settings.statutFiscal === 'Auto Entrepreneur' ||
    settings.statutFiscal === 'Micro-entreprise';

  const activeMonth = useMemo(() => {
    if (typeof month === 'number' && month >= 0 && month <= 11) return month;
    const now = new Date();
    return now.getFullYear() === year ? now.getMonth() : 11;
  }, [month, year]);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const maxYear = Math.max(year, new Date().getFullYear());
    const startIso = isMicro
      ? `${year - 1}-12-31T00:00:00`
      : `${year - 1}-01-01T00:00:00`;
    const endIso = `${maxYear + 1}-01-01T23:59:59`;

    try {
      const [platRes, privRes] = await Promise.all([
        supabase
          .from('courses')
          .select('id, date_course, ca_brut, plateforme, course_analyse_id, created_at')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .limit(5000),
        supabase
          .from('courses_prives')
          .select('id, date_course, montant_ttc, created_at')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .limit(5000),
      ]);

      setPlatCourses((platRes.data as CoursePlateforme[]) || []);
      setPrivCourses((privRes.data as CoursePrivee[]) || []);
    } finally {
      setLoading(false);
    }
  }, [user, year, isMicro]);

  useEffect(() => {
    void loadData();
    const onRefresh = () => {
      void loadData();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onRefresh);
    window.addEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onRefresh);
      window.removeEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    };
  }, [loadData]);

  const storedPlatCommissions = useMemo(
    () => getPlatformCommissionMap(user?.id),
    [user?.id, platCourses]
  );

  // --- Micro-entreprise metrics ---
  const microStats = useMemo(() => {
    const microCap = getMicroCapForYear(year);
    const yearPlat = platCourses.filter((c) => {
      const d = parseLocalDate(c.date_course);
      return d !== null && d.getFullYear() === year;
    });
    const yearPriv = privCourses.filter((c) => {
      const d = parseLocalDate(c.date_course);
      return d !== null && d.getFullYear() === year;
    });

    let caPercu = 0;
    let caClientEstime = 0;

    for (const c of yearPlat) {
      const ca = Number(c.ca_brut || 0);
      const commPct = resolvePlatformCommissionPct(
        c,
        storedPlatCommissions,
        getCommissionForPlatform
      );
      const clientTotal = commPct < 100 ? ca / (1 - commPct / 100) : ca;
      caPercu += ca;
      caClientEstime += clientTotal;
    }

    for (const c of yearPriv) {
      const ca = Number(c.montant_ttc || 0);
      caPercu += ca;
      caClientEstime += ca;
    }

    const now = new Date();
    const isCurrentYear = now.getFullYear() === year;
    const elapsedDays = isCurrentYear ? getDayOfYear(now) : getDaysInYear(year);
    const totalDays = getDaysInYear(year);
    const projectedAnnualCa =
      isCurrentYear && elapsedDays > 0 ? (caPercu / elapsedDays) * totalDays : caPercu;

    const pctTvaBase = (caPercu / TVA_BASE_THRESHOLD) * 100;
    const pctTvaMaj = (caPercu / TVA_MAJORATED_THRESHOLD) * 100;
    const pctMicro = (caPercu / microCap) * 100;

    return {
      microCap,
      nbCourses: yearPlat.length + yearPriv.length,
      caPercu,
      caClientEstime,
      isCurrentYear,
      projectedAnnualCa,
      pctTvaBase,
      pctTvaMaj,
      pctMicro,
      tvaBaseMarkerPct: (TVA_BASE_THRESHOLD / TVA_MAJORATED_THRESHOLD) * 100,
      resteAvantTvaBase: Math.max(0, TVA_BASE_THRESHOLD - caPercu),
      resteAvantTvaMaj: Math.max(0, TVA_MAJORATED_THRESHOLD - caPercu),
      resteAvantMicro: Math.max(0, microCap - caPercu),
      tvaExceededBase: caPercu >= TVA_BASE_THRESHOLD,
      tvaExceededMaj: caPercu >= TVA_MAJORATED_THRESHOLD,
      microExceeded: caPercu >= microCap,
    };
  }, [year, platCourses, privCourses, storedPlatCommissions, getCommissionForPlatform]);

  // --- Sociétés CA3 (Réforme 2027) metrics ---
  const ca3Stats = useMemo(() => {
    let caPrevYear = 0;
    let caCurrYear = 0;

    for (const c of platCourses) {
      const d = parseLocalDate(c.date_course);
      if (!d) continue;
      const ca = Number(c.ca_brut || 0);
      if (d.getFullYear() === year - 1) caPrevYear += ca;
      if (d.getFullYear() === year) caCurrYear += ca;
    }

    for (const c of privCourses) {
      const d = parseLocalDate(c.date_course);
      if (!d) continue;
      const ca = Number(c.montant_ttc || 0);
      if (d.getFullYear() === year - 1) caPrevYear += ca;
      if (d.getFullYear() === year) caCurrYear += ca;
    }

    const exceeds2027Thresholds =
      caPrevYear > REFORM_2027_PREV_YEAR_LIMIT || caCurrYear > REFORM_2027_CURR_YEAR_LIMIT;
    const preferredFreq = settings.tvaDeclarationFreq === 'mensuelle' ? 'mensuelle' : 'trimestrielle';
    const effectiveFreq: 'trimestrielle' | 'mensuelle' = exceeds2027Thresholds
      ? 'mensuelle'
      : preferredFreq;

    const declaredDate = settings.tvaDeclaredAtIso ? new Date(settings.tvaDeclaredAtIso) : null;
    const hasValidReset = declaredDate !== null && !Number.isNaN(declaredDate.getTime());

    const quarterIndex = Math.floor(activeMonth / 3);
    const quarterStartMonth = quarterIndex * 3;
    const quarterEndMonth = quarterStartMonth + 2;

    const isInPeriod = (
      dateCourse: string | null | undefined,
      createdAt: string | null | undefined
    ): boolean => {
      if (hasValidReset && declaredDate) {
        return isRideAfterDeclaration(dateCourse, createdAt, declaredDate);
      }
      const d = parseLocalDate(dateCourse);
      if (!d || d.getFullYear() !== year) return false;
      if (effectiveFreq === 'mensuelle') {
        return d.getMonth() === activeMonth;
      }
      return d.getMonth() >= quarterStartMonth && d.getMonth() <= quarterEndMonth;
    };

    const tvaActive = settings.tvaApplicable !== false;
    let tvaPlateforme = 0;
    let tvaPrivee = 0;
    let nbCourses = 0;

    for (const c of platCourses) {
      if (!isInPeriod(c.date_course, c.created_at)) continue;
      nbCourses += 1;
      if (tvaActive) {
        const ca = Number(c.ca_brut || 0);
        const commPct = resolvePlatformCommissionPct(
          c,
          storedPlatCommissions,
          getCommissionForPlatform
        );
        const clientTotal = commPct < 100 ? ca / (1 - commPct / 100) : ca;
        tvaPlateforme += clientTotal * 0.1;
      }
    }

    for (const c of privCourses) {
      if (!isInPeriod(c.date_course, c.created_at)) continue;
      nbCourses += 1;
      if (tvaActive) {
        tvaPrivee += Number(c.montant_ttc || 0) * 0.1;
      }
    }

    const tvaCollectee = tvaPlateforme + tvaPrivee;
    const dedRes = tvaActive
      ? computePeriodDeductibleTva(settings.tvaDeductibleEntries, {
          year,
          startMonth: effectiveFreq === 'mensuelle' ? activeMonth : quarterStartMonth,
          endMonth: effectiveFreq === 'mensuelle' ? activeMonth : quarterEndMonth,
          afterDate: hasValidReset ? declaredDate : null,
        })
      : { total: 0, count: 0 };
    const tvaDeductible = dedRes.total;
    const tvaNetRaw = roundEuro2(tvaCollectee - tvaDeductible);
    const tvaTotal = Math.max(0, tvaNetRaw);
    const creditTva = Math.max(0, roundEuro2(tvaDeductible - tvaCollectee));

    const periodLabel = hasValidReset && declaredDate
      ? `Depuis la remise à zéro du ${formatDateFr(declaredDate)}`
      : effectiveFreq === 'mensuelle'
        ? `Période : ${formatMonthYearFr(year, activeMonth)}`
        : `Période : ${QUARTER_LABELS[quarterIndex]} ${year}`;

    return {
      caPrevYear,
      caCurrYear,
      exceeds2027Thresholds,
      preferredFreq,
      effectiveFreq,
      hasValidReset,
      declaredDate,
      tvaActive,
      tvaPlateforme,
      tvaPrivee,
      tvaCollectee,
      tvaDeductible,
      tvaDeductibleCount: dedRes.count,
      creditTva,
      tvaTotal,
      nbCourses,
      periodLabel,
    };
  }, [
    platCourses,
    privCourses,
    year,
    activeMonth,
    settings.tvaDeclarationFreq,
    settings.tvaDeclaredAtIso,
    settings.tvaApplicable,
    settings.tvaDeductibleEntries,
    storedPlatCommissions,
    getCommissionForPlatform,
  ]);

  const handleConfirmReset = () => {
    updateSettings({
      tvaDeclaredAtIso: new Date().toISOString(),
      tvaLastDeclaredAmount: Number(ca3Stats.tvaTotal.toFixed(2)),
    });
    setConfirmingReset(false);
  };

  const handleClearReset = () => {
    updateSettings({
      tvaDeclaredAtIso: null,
    });
    setConfirmingReset(false);
  };

  const disclaimerBlock = (
    <p className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 px-3 py-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
      <strong className="font-semibold text-slate-600 dark:text-slate-300">
        À titre indicatif uniquement :
      </strong>{' '}
      ce calcul ne relève pas d&apos;un véritable calcul comptable ni fiscal (TVA déductible sur
      achats, régularisations et spécificités non incluses). Validez toujours vos montants avec
      votre expert-comptable.
    </p>
  );

  // ==========================
  // MODE 1 : MICRO-ENTREPRISE
  // ==========================
  if (isMicro) {
    const tvaMeta = getAlertMeta(
      microStats.tvaExceededMaj
        ? 100
        : microStats.tvaExceededBase
          ? Math.max(85, microStats.pctTvaMaj)
          : microStats.pctTvaBase
    );
    const microMeta = getAlertMeta(microStats.pctMicro);

    return (
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                tvaMeta.level === 'crit' || microMeta.level === 'crit'
                  ? 'bg-red-500/15 text-red-500'
                  : tvaMeta.level === 'warn' || microMeta.level === 'warn'
                    ? 'bg-amber-500/15 text-amber-500'
                    : 'bg-emerald-500/15 text-emerald-500'
              }`}
            >
              {tvaMeta.level === 'crit' || microMeta.level === 'crit' ? (
                <ShieldAlert className="h-5 w-5" />
              ) : tvaMeta.level === 'warn' || microMeta.level === 'warn' ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <CheckCircle2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Seuils annuels {year} · TVA &amp; Micro-entreprise
                </h2>
                <button
                  type="button"
                  onClick={() => setShowInfo((v) => !v)}
                  aria-label="Explication des seuils fiscaux VTC"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                CA cumulé du 1er janv. au 31 déc. {year} :{' '}
                <strong className="font-mono-nums text-slate-900 dark:text-white">
                  {formatEuro(microStats.caPercu, 0)}
                </strong>{' '}
                ({microStats.nbCourses} course{microStats.nbCourses > 1 ? 's' : ''})
                {microStats.caClientEstime > microStats.caPercu + 1 && (
                  <>
                    {' · '}
                    <span className="font-mono-nums">
                      CA client est. {formatEuro(microStats.caClientEstime, 0)}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

        {showInfo && (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200 space-y-1">
            <p>
              <strong>Franchise en base de TVA (services VTC)</strong> : seuil de base{' '}
              <strong>37 500 €</strong> (TVA l&apos;année suivante) et seuil majoré{' '}
              <strong>41 250 €</strong> (TVA due dès le jour du dépassement).
            </p>
            <p>
              <strong>Plafond micro-entreprise (prestations de services)</strong> :{' '}
              <strong>{formatEuro(microStats.microCap, 0)}</strong> pour {year} (sortie du régime
              après deux années consécutives de dépassement).
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Attention : selon l&apos;URSSAF, le CA à déclarer inclut les commissions prélevées par
              les plateformes — vérifiez toujours avec votre expert-comptable.
            </p>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-28 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Jauge 1 : Seuils de franchise de TVA */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Franchise de TVA (10 %)
                </p>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${tvaMeta.badgeClass}`}
                >
                  {microStats.tvaExceededMaj
                    ? 'TVA obligatoire dès aujourd’hui'
                    : microStats.tvaExceededBase
                      ? 'Seuil de base dépassé'
                      : tvaMeta.label}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2 font-mono-nums">
                <span className={`text-xl font-extrabold ${tvaMeta.textClass}`}>
                  {formatEuro(microStats.caPercu, 0)}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Base 37 500 € · Maj. 41 250 €
                </span>
              </div>

              <div className="relative h-3 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-visible">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${tvaMeta.barClass}`}
                  style={{ width: `${Math.min(100, Math.max(0, microStats.pctTvaMaj))}%` }}
                />
                <div
                  title="Seuil de base TVA : 37 500 €"
                  className="pointer-events-none absolute -top-1 -bottom-1 w-0.5 rounded-full bg-slate-900/75 dark:bg-white/85"
                  style={{ left: `${microStats.tvaBaseMarkerPct}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-mono-nums">
                  {microStats.tvaExceededMaj
                    ? 'Seuil majoré dépassé — activez l’option TVA'
                    : microStats.tvaExceededBase
                      ? `Reste ${formatEuro(microStats.resteAvantTvaMaj, 0)} avant seuil majoré`
                      : `Reste ${formatEuro(microStats.resteAvantTvaBase, 0)} avant 37 500 €`}
                </span>
                <span className="font-mono-nums font-bold text-slate-700 dark:text-slate-200">
                  {formatNumber(microStats.pctTvaBase, 0)} %
                </span>
              </div>
            </div>

            {/* Jauge 2 : Plafond Micro-entreprise */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Plafond Micro-entreprise
                </p>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${microMeta.badgeClass}`}
                >
                  {microMeta.label}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2 font-mono-nums">
                <span className={`text-xl font-extrabold ${microMeta.textClass}`}>
                  {formatEuro(microStats.caPercu, 0)}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  / {formatEuro(microStats.microCap, 0)}
                </span>
              </div>

              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${microMeta.barClass}`}
                  style={{ width: `${Math.min(100, Math.max(0, microStats.pctMicro))}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-mono-nums">
                  {microStats.microExceeded
                    ? `Dépassé de ${formatEuro(microStats.caPercu - microStats.microCap, 0)}`
                    : `Reste ${formatEuro(microStats.resteAvantMicro, 0)}`}
                </span>
                <span className="font-mono-nums font-bold text-slate-700 dark:text-slate-200">
                  {formatNumber(microStats.pctMicro, 0)} %
                </span>
              </div>
            </div>
          </div>
        )}

        {!loading && microStats.isCurrentYear && microStats.caPercu > 0 && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              microStats.projectedAnnualCa >= microStats.microCap
                ? 'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300'
                : microStats.projectedAnnualCa >= TVA_BASE_THRESHOLD
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-slate-600 dark:text-slate-300'
            }`}
          >
            <span>
              Au rythme actuel, projection annuelle fin {year} :{' '}
              <strong className="font-mono-nums">
                {formatEuro(microStats.projectedAnnualCa, 0)}
              </strong>
            </span>
            {microStats.projectedAnnualCa >= microStats.microCap ? (
              <span className="font-semibold">
                Risque de dépassement du plafond micro-entreprise
              </span>
            ) : microStats.projectedAnnualCa >= TVA_MAJORATED_THRESHOLD ? (
              <span className="font-semibold">Risque de passage obligatoire à la TVA</span>
            ) : microStats.projectedAnnualCa >= TVA_BASE_THRESHOLD ? (
              <span className="font-semibold">Approche du seuil de base TVA (37 500 €)</span>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                Franchise de TVA préservée
              </span>
            )}
          </div>
        )}

        {(() => {
          const elig = evaluateTvaRecoveryEligibility(
            settings.statutFiscal,
            settings.tvaApplicable !== false,
            microStats.caPercu
          );
          return (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                TVA récupérable sur vos frais :{' '}
                <span
                  className={
                    elig.canRecover
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {elig.shortLabel}
                </span>
              </p>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {elig.explanation}
              </p>
            </div>
          );
        })()}

        {disclaimerBlock}
      </section>
    );
  }

  // ==========================
  // MODE 2 : SOCIÉTÉS — TVA CA3 (RÉFORME 2027)
  // ==========================
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              ca3Stats.exceeds2027Thresholds
                ? 'bg-red-500/15 text-red-500'
                : 'bg-amber-500/15 text-amber-500'
            }`}
          >
            <ReceiptText className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Déclaration TVA (CA3 · Réforme 2027)
              </h2>
              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                aria-label="Explication de la réforme TVA CA3 2027"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Statut {settings.statutFiscal} ·{' '}
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Rythme {ca3Stats.effectiveFreq === 'trimestrielle' ? 'trimestriel' : 'mensuel'}
              </span>
              {ca3Stats.exceeds2027Thresholds
                ? ' (obligatoire — seuil dépassé)'
                : ca3Stats.effectiveFreq === 'mensuelle'
                  ? ' (option volontaire)'
                  : ' (par défaut)'}
            </p>
          </div>
        </div>

        <span
          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
            ca3Stats.exceeds2027Thresholds
              ? 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {ca3Stats.exceeds2027Thresholds ? 'Mensuel obligatoire' : 'Seuils CA3 respectés'}
        </span>
      </div>

      {showInfo && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-3 text-xs leading-relaxed text-slate-700 dark:text-slate-200 space-y-1.5">
          <p className="font-semibold text-slate-900 dark:text-white">
            Nouveau fonctionnement à partir de 2027 (Déclarations CA3)
          </p>
          <p>
            <strong>Trimestrielle (par défaut)</strong> si le CA de l&apos;année précédente est{' '}
            <strong>≤ 1 000 000 €</strong> et le CA de l&apos;année en cours est{' '}
            <strong>≤ 1 100 000 €</strong>.
          </p>
          <p>
            <strong>Mensuelle</strong> en cas de dépassement de l&apos;un de ces seuils, ou sur{' '}
            <strong>option volontaire</strong> pour le mensuel.
          </p>
        </div>
      )}

      {/* Sélecteur de périodicité CA3 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 px-3.5 py-2.5">
        <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
          <p>
            CA {year - 1} :{' '}
            <strong className="font-mono-nums text-slate-800 dark:text-slate-200">
              {formatEuro(ca3Stats.caPrevYear, 0)}
            </strong>{' '}
            / 1 000 000 €
          </p>
          <p>
            CA {year} :{' '}
            <strong className="font-mono-nums text-slate-800 dark:text-slate-200">
              {formatEuro(ca3Stats.caCurrYear, 0)}
            </strong>{' '}
            / 1 100 000 €
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1221] p-1">
          <button
            type="button"
            disabled={ca3Stats.exceeds2027Thresholds}
            onClick={() => updateSettings({ tvaDeclarationFreq: 'trimestrielle' })}
            className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
              ca3Stats.effectiveFreq === 'trimestrielle'
                ? 'bg-emerald-500 text-slate-950'
                : ca3Stats.exceeds2027Thresholds
                  ? 'text-slate-400 dark:text-slate-600 cursor-not-allowed'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Trimestrielle
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ tvaDeclarationFreq: 'mensuelle' })}
            className={`min-h-[34px] rounded-md px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
              ca3Stats.effectiveFreq === 'mensuelle'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Mensuelle
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-32 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      ) : (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 dark:bg-slate-900/55 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                {ca3Stats.creditTva > 0
                  ? 'Crédit de TVA estimé'
                  : 'TVA nette estimée à déclarer'}
              </p>
              <p
                className={`font-mono-nums text-3xl font-extrabold ${
                  ca3Stats.creditTva > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {ca3Stats.creditTva > 0
                  ? `+ ${formatEuro(ca3Stats.creditTva)}`
                  : formatEuro(ca3Stats.tvaTotal)}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {ca3Stats.periodLabel} · {ca3Stats.nbCourses} course
                {ca3Stats.nbCourses > 1 ? 's' : ''}
              </p>
              {ca3Stats.tvaActive ? (
                <div className="space-y-0.5 font-mono-nums text-[11px] text-slate-500 dark:text-slate-400">
                  <p>
                    Collectée (10 %) : {formatEuro(ca3Stats.tvaCollectee)}{' '}
                    <span className="text-slate-400 dark:text-slate-500">
                      (Plat. {formatEuro(ca3Stats.tvaPlateforme)} · Priv.{' '}
                      {formatEuro(ca3Stats.tvaPrivee)})
                    </span>
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-400">
                    TVA récupérable (frais &amp; factures) : − {formatEuro(ca3Stats.tvaDeductible)}
                    {ca3Stats.tvaDeductibleCount > 0
                      ? ` (${ca3Stats.tvaDeductibleCount} facture${ca3Stats.tvaDeductibleCount > 1 ? 's' : ''})`
                      : ''}
                  </p>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Option TVA désactivée dans vos Réglages (0,00 € compté).
                </p>
              )}
            </div>

            {!confirmingReset ? (
              <button
                type="button"
                onClick={() => setConfirmingReset(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                TVA déclarée — Remettre à zéro
              </button>
            ) : (
              <div className="w-full sm:w-auto rounded-xl border border-amber-500/45 bg-white dark:bg-[#0B1221] p-3 space-y-2.5">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Confirmer la déclaration de{' '}
                  <strong className="font-mono-nums">{formatEuro(ca3Stats.tvaTotal)}</strong> et
                  remettre le compteur à zéro ?
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(false)}
                    className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmReset}
                    className="min-h-[34px] rounded-lg bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    Confirmer
                  </button>
                </div>
              </div>
            )}
          </div>

          {ca3Stats.hasValidReset && ca3Stats.declaredDate && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-3 text-[11px] text-slate-600 dark:text-slate-300">
              <span>
                Dernière déclaration enregistrée le{' '}
                <strong>{formatDateFr(ca3Stats.declaredDate)}</strong>
                {typeof settings.tvaLastDeclaredAmount === 'number' && (
                  <>
                    {' — '}
                    <strong className="font-mono-nums">
                      {formatEuro(settings.tvaLastDeclaredAmount)}
                    </strong>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={handleClearReset}
                className="font-semibold text-cyan-700 dark:text-cyan-400 underline underline-offset-2 hover:opacity-80"
              >
                Revenir à la période complète
              </button>
            </div>
          )}
        </div>
      )}

      {disclaimerBlock}
    </section>
  );
};
