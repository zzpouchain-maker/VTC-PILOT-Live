import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronRight, Target, TrendingDown, TrendingUp } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { formatEuro, formatNumber } from '../lib/format';
import {
  getPlatformCommissionMap,
  resolvePlatformCommissionPct,
} from '../lib/platformRideCommission';
import { supabase } from '../lib/supabase';
import { getGoalTier, getMarginTier, TIER_STYLES } from '../lib/thresholds';
import {
  ChargeFixe,
  CoursePlateforme,
  CoursePrivee,
  DepensePonctuelle,
} from '../types/vtc';

export const FINANCES_UPDATED_EVENT = 'vtc:finances-updated';

interface MonthlyGoalProjectionProps {
  onOpenFinances: () => void;
}

const WORK_DAYS_OPTIONS = [4, 5, 6, 7] as const;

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

function toLocalDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isDateInMonth(rawDate: string | undefined | null, year: number, month: number): boolean {
  const parsed = parseLocalDate(rawDate);
  if (!parsed) return false;
  return parsed.getFullYear() === year && parsed.getMonth() === month;
}

function normalizeChargeKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}

function computeActiveFixedChargesTotal(fixes: ChargeFixe[], year: number, month: number): number {
  const groups = new Map<string, ChargeFixe[]>();
  for (const item of fixes) {
    const key = normalizeChargeKey(item.nom || '') || item.id;
    const arr = groups.get(key) || [];
    arr.push(item);
    groups.set(key, arr);
  }

  let total = 0;
  for (const groupItems of groups.values()) {
    const eligible = [...groupItems]
      .sort((a, b) => {
        const da = parseLocalDate(a.date_charge)?.getTime() ?? 0;
        const db = parseLocalDate(b.date_charge)?.getTime() ?? 0;
        if (da !== db) return da - db;
        const ca = a.created_at ? new Date(a.created_at).getTime() : 0;
        const cb = b.created_at ? new Date(b.created_at).getTime() : 0;
        return ca - cb;
      })
      .filter((c) => {
        const d = parseLocalDate(c.date_charge);
        if (!d) return false;
        return d.getFullYear() < year || (d.getFullYear() === year && d.getMonth() <= month);
      });

    if (eligible.length > 0) {
      total += Number(eligible[eligible.length - 1].montant || 0);
    }
  }
  return total;
}

function getCurrentMonthQueryBounds(now: Date) {
  const y = now.getFullYear();
  const m = now.getMonth();
  const start = new Date(y, m, 0); // -1 day padding for UTC offsets
  const end = new Date(y, m + 1, 2);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    startIso: `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T00:00:00`,
    endIso: `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}T23:59:59`,
  };
}

export const MonthlyGoalProjection: React.FC<MonthlyGoalProjectionProps> = ({
  onOpenFinances,
}) => {
  const { user } = useAuth();
  const { settings, updateSettings, getCommissionForPlatform } = useDriverSettings();

  const [loading, setLoading] = useState(true);
  const [platCourses, setPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [chargesFixes, setChargesFixes] = useState<ChargeFixe[]>([]);
  const [depensesPonctuelles, setDepensesPonctuelles] = useState<DepensePonctuelle[]>([]);
  const [goalDraft, setGoalDraft] = useState<string>(() =>
    settings.objectifMensuel && settings.objectifMensuel > 0
      ? String(Math.round(settings.objectifMensuel))
      : ''
  );

  useEffect(() => {
    const parsed = parseFloat(goalDraft);
    const normalizedDraft = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
    const savedVal =
      settings.objectifMensuel && settings.objectifMensuel > 0
        ? Math.round(settings.objectifMensuel)
        : 0;
    if (normalizedDraft !== savedVal) {
      setGoalDraft(savedVal > 0 ? String(savedVal) : '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.objectifMensuel]);

  const loadMonthData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { startIso, endIso } = getCurrentMonthQueryBounds(new Date());

    try {
      const [platRes, privRes, fixRes, poncRes] = await Promise.all([
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .order('date_course', { ascending: false })
          .limit(2000),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .order('date_course', { ascending: false })
          .limit(2000),
        supabase
          .from('charges_fixes')
          .select('*')
          .eq('user_id', user.id)
          .order('date_charge', { ascending: false }),
        supabase
          .from('depense_ponctuelle')
          .select('*')
          .eq('user_id', user.id)
          .order('date_depense', { ascending: false }),
      ]);

      setPlatCourses((platRes.data as CoursePlateforme[]) || []);
      setPrivCourses((privRes.data as CoursePrivee[]) || []);
      setChargesFixes((fixRes.data as ChargeFixe[]) || []);
      setDepensesPonctuelles((poncRes.data as DepensePonctuelle[]) || []);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadMonthData();
    const onRefresh = () => {
      void loadMonthData();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onRefresh);
    window.addEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onRefresh);
      window.removeEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    };
  }, [loadMonthData]);

  const storedPlatCommissions = useMemo(
    () => getPlatformCommissionMap(user?.id),
    [user?.id, platCourses]
  );

  const joursParSemaine = useMemo(() => {
    const raw = Number(settings.joursTravailParSemaine);
    if (Number.isFinite(raw) && raw >= 1 && raw <= 7) return Math.round(raw);
    return 5;
  }, [settings.joursTravailParSemaine]);

  const metrics = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const monthLabel = now.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();
    const todayDay = now.getDate();
    const joursCalendairesRestants = Math.max(0, totalDaysInMonth - todayDay);

    // Remaining working days accounting for planned rest days (based on driver's weekly schedule)
    const joursTravailRestants =
      joursCalendairesRestants > 0
        ? Math.max(1, Math.round((joursCalendairesRestants * joursParSemaine) / 7))
        : 0;
    const joursReposRestants = Math.max(0, joursCalendairesRestants - joursTravailRestants);

    const monthPlat = platCourses.filter((c) => isDateInMonth(c.date_course, year, month));
    const monthPriv = privCourses.filter((c) => isDateInMonth(c.date_course, year, month));
    const totalFixes = computeActiveFixedChargesTotal(chargesFixes, year, month);
    const totalPonctuelles = depensesPonctuelles
      .filter((d) => isDateInMonth(d.date_depense, year, month))
      .reduce((acc, d) => acc + Number(d.montant || 0), 0);

    const applyTva = settings.tvaApplicable !== false;
    let caMois = 0;
    let kmMois = 0;
    let coutCarburant = 0;
    let tvaAReverser = 0;
    const workedDays = new Set<string>();

    for (const c of monthPlat) {
      const ca = Number(c.ca_brut || 0);
      const km = Number(c.kilometres || 0);
      const commPct = resolvePlatformCommissionPct(
        c,
        storedPlatCommissions,
        getCommissionForPlatform
      );
      const clientTotal = commPct < 100 ? ca / (1 - commPct / 100) : ca;
      const conso = c.consommation && c.consommation > 0 ? c.consommation : settings.consommation;
      const prix =
        c.prix_carburant && c.prix_carburant > 0 ? c.prix_carburant : settings.prixCarburant;

      caMois += ca;
      kmMois += km;
      coutCarburant += (km * conso * prix) / 100;
      if (applyTva) {
        tvaAReverser += clientTotal * 0.1;
      }
      const d = parseLocalDate(c.date_course);
      if (d) workedDays.add(toLocalDateKey(d));
    }

    for (const c of monthPriv) {
      const ca = Number(c.montant_ttc || 0);
      const km = Number(c.kilometres || 0);
      const conso = c.consommation && c.consommation > 0 ? c.consommation : settings.consommation;
      const prix =
        c.prix_carburant && c.prix_carburant > 0 ? c.prix_carburant : settings.prixCarburant;

      caMois += ca;
      kmMois += km;
      coutCarburant += (km * conso * prix) / 100;
      if (applyTva) {
        tvaAReverser += ca * 0.1;
      }
      const d = parseLocalDate(c.date_course);
      if (d) workedDays.add(toLocalDateKey(d));
    }

    const joursTravailles = workedDays.size;
    const moyenneJourTravaille = joursTravailles > 0 ? caMois / joursTravailles : 0;

    // End-of-month projection honoring planned rest days (joursParSemaine)
    const caProjete =
      joursTravailles > 0 ? caMois + moyenneJourTravaille * joursTravailRestants : 0;
    const ratioProjection = caMois > 0 ? caProjete / caMois : 1;
    const carburantProjete = coutCarburant * ratioProjection;
    const tvaProjetee = tvaAReverser * ratioProjection;
    const margeProjetee =
      caProjete - (totalFixes + totalPonctuelles + carburantProjete + tvaProjetee);

    // Objective calculation: custom override OR auto from desired salary + all charges/taxes
    const salaireSouhaite = Math.max(0, Number(settings.salaireSouhaite || 0));
    const tauxUrssaf = Math.max(0, Number(settings.tauxCotisationSociete || 0));
    const urssafEstimee = salaireSouhaite * (tauxUrssaf / 100);
    const customGoal =
      settings.objectifMensuel && settings.objectifMensuel > 0
        ? Number(settings.objectifMensuel)
        : 0;
    const autoGoalFromSalary =
      salaireSouhaite > 0
        ? Math.ceil(
            salaireSouhaite +
              urssafEstimee +
              totalFixes +
              totalPonctuelles +
              carburantProjete +
              tvaProjetee
          )
        : 0;
    const expectedWorkDaysInMonth = Math.max(1, Math.round((totalDaysInMonth * joursParSemaine) / 7));
    const autoGoalFallback = Math.max(
      1000,
      Math.round((settings.objectifSession || 200) * expectedWorkDaysInMonth)
    );
    const isCustomGoal = customGoal > 0;
    const objectifMensuel = isCustomGoal
      ? customGoal
      : autoGoalFromSalary > 0
        ? autoGoalFromSalary
        : autoGoalFallback;

    const goalSourceMode: 'custom' | 'salary' | 'session' = isCustomGoal
      ? 'custom'
      : autoGoalFromSalary > 0
        ? 'salary'
        : 'session';

    const progressionPct = objectifMensuel > 0 ? (caMois / objectifMensuel) * 100 : 0;
    const expectedPctToday = (todayDay / totalDaysInMonth) * 100;
    const resteAFaire = Math.max(0, objectifMensuel - caMois);
    const surplus = Math.max(0, caMois - objectifMensuel);
    const joursPourCible = Math.max(1, joursTravailRestants);
    const aFaireParJour = resteAFaire > 0 ? resteAFaire / joursPourCible : 0;

    // Pace vs goal
    const ecartRythme = caProjete - objectifMensuel;
    const paceStatus: 'avance' | 'temps' | 'retard' =
      caMois === 0
        ? 'retard'
        : progressionPct >= 100 || ecartRythme >= objectifMensuel * 0.02
          ? 'avance'
          : ecartRythme >= -objectifMensuel * 0.05
            ? 'temps'
            : 'retard';

    return {
      monthLabel,
      todayDay,
      totalDaysInMonth,
      joursCalendairesRestants,
      joursTravailRestants,
      joursReposRestants,
      joursTravailles,
      nbCourses: monthPlat.length + monthPriv.length,
      caMois,
      kmMois,
      totalFixes,
      totalPonctuelles,
      carburantProjete,
      tvaProjetee,
      salaireSouhaite,
      urssafEstimee,
      moyenneJourTravaille,
      caProjete,
      margeProjetee,
      objectifMensuel,
      expectedWorkDaysInMonth,
      goalSourceMode,
      progressionPct,
      expectedPctToday,
      resteAFaire,
      surplus,
      aFaireParJour,
      paceStatus,
      applyTva,
    };
  }, [
    platCourses,
    privCourses,
    chargesFixes,
    depensesPonctuelles,
    settings,
    storedPlatCommissions,
    getCommissionForPlatform,
    joursParSemaine,
  ]);

  const goalStyle = TIER_STYLES[getGoalTier(Math.min(100, metrics.progressionPct))];
  const projMarginStyle = TIER_STYLES[getMarginTier(metrics.margeProjetee, metrics.caProjete)];

  const handleGoalInputChange = (raw: string) => {
    setGoalDraft(raw);
    const cleaned = raw.replace(',', '.');
    const parsed = parseFloat(cleaned);
    if (!raw.trim() || Number.isNaN(parsed) || parsed <= 0) {
      updateSettings({ objectifMensuel: 0 });
      return;
    }
    updateSettings({ objectifMensuel: Math.round(parsed) });
  };

  const handleWorkDaysChange = (days: number) => {
    updateSettings({ joursTravailParSemaine: days });
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white capitalize">
                Objectif {metrics.monthLabel}
              </h2>
              {metrics.caMois > 0 && (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                    metrics.paceStatus === 'avance'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : metrics.paceStatus === 'temps'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        : 'border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {metrics.paceStatus === 'retard' ? (
                    <TrendingDown className="h-3 w-3" />
                  ) : (
                    <TrendingUp className="h-3 w-3" />
                  )}
                  <span>
                    {metrics.paceStatus === 'avance'
                      ? 'En avance'
                      : metrics.paceStatus === 'temps'
                        ? 'Dans les temps'
                        : 'Sous le rythme'}
                  </span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Jour {metrics.todayDay} / {metrics.totalDaysInMonth} ·{' '}
              {metrics.joursCalendairesRestants > 0
                ? `${metrics.joursTravailRestants} j travaillés restants (${metrics.joursReposRestants} j repos)`
                : 'Dernier jour du mois'}{' '}
              · {metrics.joursTravailles} j déjà roulé{metrics.joursTravailles > 1 ? 's' : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFinances}
          className="inline-flex items-center gap-1 self-start sm:self-center text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
        >
          <span>Détail Finances</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Jauge + Objectif CA éditable */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Target className={`h-4 w-4 shrink-0 ${goalStyle.text}`} />
                <label
                  htmlFor="objectif-mensuel-input"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Objectif CA (€)
                </label>
                <input
                  id="objectif-mensuel-input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="50"
                  value={goalDraft}
                  placeholder={String(Math.round(metrics.objectifMensuel))}
                  onChange={(e) => handleGoalInputChange(e.target.value)}
                  className="w-28 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/70 px-2.5 text-right font-mono-nums text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
                {metrics.goalSourceMode === 'custom' && (
                  <button
                    type="button"
                    onClick={() => handleGoalInputChange('')}
                    className="rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                  >
                    Revenir en auto
                  </button>
                )}
              </div>

              <div className="flex items-baseline gap-2.5 font-mono-nums">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  <strong className="text-sm text-slate-900 dark:text-white">
                    {formatEuro(metrics.caMois, 0)}
                  </strong>{' '}
                  / {formatEuro(metrics.objectifMensuel, 0)}
                </span>
                <span className={`text-sm font-extrabold ${goalStyle.text}`}>
                  {formatNumber(metrics.progressionPct, 0)} %
                </span>
              </div>
            </div>

            {/* Barre de progression avec repère du jour actuel */}
            <div className="relative h-3 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-visible">
              <div
                className={`h-full rounded-full transition-all duration-300 ${goalStyle.bg}`}
                style={{ width: `${Math.min(100, Math.max(0, metrics.progressionPct))}%` }}
              />
              <div
                title={`Repère calendaire du jour ${metrics.todayDay} (${formatNumber(metrics.expectedPctToday, 0)}%)`}
                className="pointer-events-none absolute -top-1 -bottom-1 w-0.5 rounded-full bg-slate-900/70 dark:bg-white/80"
                style={{ left: `${Math.min(99.5, Math.max(0.5, metrics.expectedPctToday))}%` }}
              />
            </div>

            {/* Base de calcul transparente (se met à jour avec chaque dépense) */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                {metrics.goalSourceMode === 'salary' ? (
                  <>
                    Basé sur votre <strong className="text-slate-700 dark:text-slate-200">salaire souhaité ({formatEuro(metrics.salaireSouhaite, 0)})</strong> + URSSAF ({formatEuro(metrics.urssafEstimee, 0)}) + fixes ({formatEuro(metrics.totalFixes, 0)}) + ponct. ({formatEuro(metrics.totalPonctuelles, 0)}) + carb./{metrics.applyTva ? 'TVA' : 'charges'} ({formatEuro(metrics.carburantProjete + metrics.tvaProjetee, 0)}).
                  </>
                ) : metrics.goalSourceMode === 'custom' ? (
                  <>
                    Basé sur votre <strong className="text-slate-700 dark:text-slate-200">objectif CA manuel</strong> (dépenses fixes &amp; ponctuelles prises en compte dans la marge nette).
                  </>
                ) : (
                  <>
                    Basé sur <strong className="text-slate-700 dark:text-slate-200">{metrics.expectedWorkDaysInMonth} j × objectif session</strong> (renseignez votre salaire souhaité dans Finances pour inclure automatiquement vos charges et URSSAF).
                  </>
                )}
              </span>
              <span className="font-mono-nums whitespace-nowrap">
                {metrics.resteAFaire > 0
                  ? `Reste ${formatEuro(metrics.resteAFaire, 0)}`
                  : `Atteint (+${formatEuro(metrics.surplus, 0)})`}
              </span>
            </div>
          </div>

          {/* 3 Cartes Projection fin de mois */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Projection CA fin de mois
              </p>
              <p className="mt-1.5 font-mono-nums text-xl font-extrabold text-slate-900 dark:text-white">
                {formatEuro(metrics.caProjete, 0)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono-nums">
                {metrics.joursTravailles > 0
                  ? `${formatEuro(metrics.moyenneJourTravaille, 0)}/j × ${metrics.joursTravailRestants} j restants`
                  : 'En attente de courses ce mois'}
              </p>
            </div>

            <div
              className={`rounded-xl border p-3.5 ${
                metrics.caMois > 0
                  ? `${projMarginStyle.border} ${projMarginStyle.softBg}`
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45'
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Marge nette estimée
              </p>
              <p
                className={`mt-1.5 font-mono-nums text-xl font-extrabold ${
                  metrics.caMois > 0 ? projMarginStyle.text : 'text-slate-400'
                }`}
              >
                {formatEuro(metrics.margeProjetee, 0)}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Charges actuelles ({formatEuro(metrics.totalFixes + metrics.totalPonctuelles, 0)}) + carb.
                {metrics.applyTva ? ' & TVA' : ''}
              </p>
            </div>

            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                  À faire / jour travaillé
                </p>
                <div
                  className="inline-flex items-center gap-0.5 rounded-lg border border-cyan-500/30 bg-white/80 dark:bg-slate-950/60 p-0.5"
                  role="group"
                  aria-label="Rythme de jours travaillés par semaine"
                >
                  {WORK_DAYS_OPTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => handleWorkDaysChange(days)}
                      title={`Planifier ${days} jours travaillés par semaine (${7 - days} j de repos)`}
                      className={`min-h-[24px] rounded-md px-1.5 text-[10px] font-bold transition-colors whitespace-nowrap ${
                        joursParSemaine === days
                          ? 'bg-cyan-500 text-slate-950 shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {days}j
                    </button>
                  ))}
                </div>
              </div>
              <p className="font-mono-nums text-xl font-extrabold text-cyan-700 dark:text-cyan-300 leading-tight">
                {metrics.resteAFaire > 0 ? `${formatEuro(metrics.aFaireParJour, 0)} / j` : '0 € / j'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {metrics.resteAFaire > 0
                  ? metrics.joursTravailRestants > 0
                    ? `Sur ${metrics.joursTravailRestants} j travaillés (${joursParSemaine}j/sem · ${metrics.joursReposRestants} j repos)`
                    : 'Dernier jour pour boucler'
                  : 'Objectif déjà sécurisé'}
                {metrics.goalSourceMode === 'salary' && metrics.resteAFaire > 0
                  ? ' · salaire souhaité + charges'
                  : ''}
              </p>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
