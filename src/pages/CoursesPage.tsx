import React, { useCallback, useEffect, useState } from 'react';
import { Car, FileSpreadsheet, Lock, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { CsvRideImportModal } from '../components/CsvRideImportModal';
import { UnlockCountdownBadge } from '../components/FeatureLockCard';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { VtcSiteLivePromo } from '../components/VtcSiteLivePromo';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatDateFr, formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import { supabase } from '../lib/supabase';
import {
  computeCommissionEuroFromNet,
  computeCommissionPctFromNetAndEuro,
  insertPlatformRideWithCommission,
  removeStoredPlatformCommission,
} from '../lib/platformRideCommission';
import {
  getPrivateDurationMap,
  insertPrivateRideWithDuration,
  removeStoredPrivateDuration,
  resolvePrivateRideDuration,
} from '../lib/privateRideDuration';
import {
  computeRideAverageNote,
  getApproachTier,
  getHourlyTier,
  getKmTier,
  TIER_STYLES,
} from '../lib/thresholds';
import { CourseAnalyse, CoursePlateforme, CoursePrivee } from '../types/vtc';

type DatePeriod = 'jour' | 'semaine' | 'mois' | 'annee' | 'tout';

interface UnifiedRide {
  id: string;
  source: 'plateforme' | 'privee';
  title: string;
  subtitle: string;
  amount: number;
  km: number;
  durationMin: number | null;
  tauxHoraire: number | null;
  tauxApprochePct: number | null;
  date: string;
}

function isWithinPeriod(dateStr: string, period: DatePeriod, refDateStr: string): boolean {
  if (period === 'tout') return true;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return false;

  const ref = new Date(`${refDateStr}T12:00:00`);
  if (Number.isNaN(ref.getTime())) return true;

  if (period === 'jour') {
    return (
      d.getFullYear() === ref.getFullYear() &&
      d.getMonth() === ref.getMonth() &&
      d.getDate() === ref.getDate()
    );
  }

  if (period === 'semaine') {
    // French week: Monday -> Sunday
    const dayOfWeek = (ref.getDay() + 6) % 7; // 0 = Monday
    const startOfWeek = new Date(ref);
    startOfWeek.setDate(ref.getDate() - dayOfWeek);
    startOfWeek.setHours(0, 0, 0, 0);

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);
    endOfWeek.setHours(23, 59, 59, 999);

    return d >= startOfWeek && d <= endOfWeek;
  }

  if (period === 'mois') {
    return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
  }

  if (period === 'annee') {
    return d.getFullYear() === ref.getFullYear();
  }

  return true;
}

export const CoursesPage: React.FC = () => {
  const { user } = useAuth();
  const { settings, getCommissionForPlatform } = useDriverSettings();
  const { isFeatureUnlocked, openPaywall } = useEntitlements();
  const statsUnlocked = isFeatureUnlocked('stats_analyse');
  const csvUnlocked = isFeatureUnlocked('csv_import');

  const [filter, setFilter] = useState<'all' | 'plateforme' | 'privee'>('all');
  const [datePeriod, setDatePeriod] = useState<DatePeriod>(() => (statsUnlocked ? 'mois' : 'semaine'));
  const effectiveDatePeriod: DatePeriod =
    !statsUnlocked && (datePeriod === 'mois' || datePeriod === 'annee' || datePeriod === 'tout')
      ? 'semaine'
      : datePeriod;
  const [refDate, setRefDate] = useState<string>(todayIsoDate());
  const [search, setSearch] = useState('');
  const [rides, setRides] = useState<UnifiedRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);

  // Add form state
  const [rideType, setRideType] = useState<'privee' | 'plateforme'>('privee');
  const [libelle, setLibelle] = useState('');
  const [plateforme, setPlateforme] = useState('Uber');
  const [customPlateforme, setCustomPlateforme] = useState('');
  const [montant, setMontant] = useState('');
  const [commissionPct, setCommissionPct] = useState(() => String(settings.commissionUber));
  const [commissionEuro, setCommissionEuro] = useState('');
  const [commissionEditSource, setCommissionEditSource] = useState<'pct' | 'euro'>('pct');
  const [kilometres, setKilometres] = useState('');
  const [dureeMin, setDureeMin] = useState('');
  const [depart, setDepart] = useState('');
  const [arrivee, setArrivee] = useState('');
  const [dateCourse, setDateCourse] = useState(todayIsoDate());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncCommissionFromPct = (netAmtStr: string, pctStr: string) => {
    const netAmt = Number(netAmtStr) || 0;
    const pct = Math.min(99, Math.max(0, Number(pctStr) || 0));
    if (netAmt > 0 && pct > 0) {
      setCommissionEuro(computeCommissionEuroFromNet(netAmt, pct).toFixed(2));
    } else if (netAmt > 0 && pct === 0) {
      setCommissionEuro('0.00');
    } else {
      setCommissionEuro('');
    }
  };

  const openAddModal = () => {
    const activePlat = plateforme === 'Autre' ? customPlateforme || 'Autre' : plateforme;
    const presetPct = getCommissionForPlatform(activePlat);
    const pctStr = String(presetPct);
    setCommissionEditSource('pct');
    setCommissionPct(pctStr);
    syncCommissionFromPct(montant, pctStr);
    setShowModal(true);
  };

  const handlePlateformeChange = (nextPlat: string) => {
    setPlateforme(nextPlat);
    if (nextPlat !== 'Autre') {
      setCustomPlateforme('');
    }
    const presetPct = getCommissionForPlatform(
      nextPlat === 'Autre' ? customPlateforme || 'Autre' : nextPlat
    );
    const pctStr = String(presetPct);
    setCommissionEditSource('pct');
    setCommissionPct(pctStr);
    syncCommissionFromPct(montant, pctStr);
  };

  const handleMontantChange = (nextVal: string) => {
    setMontant(nextVal);
    const netAmt = Number(nextVal) || 0;
    if (commissionEditSource === 'euro') {
      const eur = Number(commissionEuro) || 0;
      if (netAmt > 0 && eur >= 0) {
        const pct = computeCommissionPctFromNetAndEuro(netAmt, eur);
        setCommissionPct(pct > 0 ? pct.toFixed(2).replace(/\.00$/, '') : '0');
      }
    } else {
      syncCommissionFromPct(nextVal, commissionPct);
    }
  };

  const handleCommissionPctChange = (nextPctStr: string) => {
    setCommissionEditSource('pct');
    setCommissionPct(nextPctStr);
    syncCommissionFromPct(montant, nextPctStr);
  };

  const handleCommissionEuroChange = (nextEurStr: string) => {
    setCommissionEditSource('euro');
    setCommissionEuro(nextEurStr);
    const netAmt = Number(montant) || 0;
    const eur = Math.max(0, Number(nextEurStr) || 0);
    if (netAmt > 0) {
      const pct = computeCommissionPctFromNetAndEuro(netAmt, eur);
      setCommissionPct(pct > 0 ? pct.toFixed(2).replace(/\.00$/, '') : '0');
    }
  };

  const loadRides = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [platRes, privRes, analyseRes] = await Promise.all([
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(300),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(300),
        supabase
          .from('course_analyse')
          .select('id, score_approche_pct_calc, euro_heure_previsionnel, temps_total_min')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(300),
      ]);

      const analysesById = new Map<string, Partial<CourseAnalyse>>();
      ((analyseRes.data || []) as Array<Partial<CourseAnalyse>>).forEach((a) => {
        if (a.id) analysesById.set(a.id, a);
      });

      const platList = ((platRes.data || []) as CoursePlateforme[]).map((c) => {
        const linked = c.course_analyse_id ? analysesById.get(c.course_analyse_id) : undefined;
        const amount = Number(c.ca_brut || 0);
        const durationMin = Number(c.heures || linked?.temps_total_min || 0) || null;
        const tauxHoraire =
          linked?.euro_heure_previsionnel != null
            ? Number(linked.euro_heure_previsionnel)
            : durationMin && durationMin > 0
              ? amount / (durationMin / 60)
              : null;
        const tauxApprochePct =
          linked?.score_approche_pct_calc != null
            ? Number(linked.score_approche_pct_calc)
            : null;

        return {
          id: c.id,
          source: 'plateforme' as const,
          title: c.plateforme || 'Plateforme',
          subtitle:
            c.adresse_depart && c.adresse_arrivee
              ? `${c.adresse_depart} → ${c.adresse_arrivee}`
              : 'Course plateforme',
          amount,
          km: Number(c.kilometres || 0),
          durationMin,
          tauxHoraire,
          tauxApprochePct,
          date: c.date_course,
        };
      });

      const storedPrivDurations = getPrivateDurationMap(user.id);
      const privList = ((privRes.data || []) as CoursePrivee[]).map((c) => {
        const amount = Number(c.montant_ttc || 0);
        const resolvedMin = resolvePrivateRideDuration(c, storedPrivDurations);
        const durationMin = resolvedMin > 0 ? resolvedMin : null;
        const tauxHoraire =
          durationMin && durationMin > 0 ? amount / (durationMin / 60) : null;
        return {
          id: c.id,
          source: 'privee' as const,
          title: c.libelle || 'Course privée',
          subtitle: 'Course privée',
          amount,
          km: Number(c.kilometres || 0),
          durationMin,
          tauxHoraire,
          tauxApprochePct: null,
          date: c.date_course,
        };
      });

      const merged = [...platList, ...privList].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
      setRides(merged);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadRides();
    const onValidated = () => {
      loadRides();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onValidated);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onValidated);
    };
  }, [loadRides]);

  const handleCreateRide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      const parsedCourseDate = new Date(`${dateCourse || todayIsoDate()}T12:00:00`);
      const isoDate = Number.isNaN(parsedCourseDate.getTime())
        ? new Date().toISOString()
        : parsedCourseDate.toISOString();
      if (rideType === 'privee') {
        await insertPrivateRideWithDuration(
          {
            user_id: user.id,
            libelle: libelle.trim() || 'Course privée',
            montant_ttc: Number(montant) || 0,
            kilometres: Number(kilometres) || 0,
            prix_carburant: settings.prixCarburant,
            consommation: settings.consommation,
            date_course: isoDate,
          },
          Number(dureeMin) || 0
        );
      } else {
        const effectivePlatform =
          plateforme === 'Autre' ? customPlateforme.trim() || 'Autre' : plateforme;
        const parsedPct = Math.min(99, Math.max(0, Number(commissionPct) || 0));
        await insertPlatformRideWithCommission(
          {
            user_id: user.id,
            plateforme: effectivePlatform,
            ca_brut: Number(montant) || 0,
            kilometres: Number(kilometres) || 0,
            heures: Number(dureeMin) || 0,
            adresse_depart: depart.trim() || null,
            adresse_arrivee: arrivee.trim() || null,
            prix_carburant: settings.prixCarburant,
            consommation: settings.consommation,
            date_course: isoDate,
          },
          parsedPct
        );
      }

      setShowModal(false);
      setLibelle('');
      setCustomPlateforme('');
      setMontant('');
      setCommissionEditSource('pct');
      setCommissionPct(String(getCommissionForPlatform(plateforme)));
      setCommissionEuro('');
      setKilometres('');
      setDureeMin('');
      setDepart('');
      setArrivee('');
      loadRides();
      window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur d'ajout");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRide = async (ride: UnifiedRide) => {
    if (!user) return;
    const table = ride.source === 'privee' ? 'courses_prives' : 'courses';
    await supabase.from(table).delete().eq('id', ride.id).eq('user_id', user.id);
    if (ride.source === 'privee') {
      removeStoredPrivateDuration(user.id, ride.id);
    } else {
      removeStoredPlatformCommission(user.id, ride.id);
    }
    loadRides();
    window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
  };

  const filteredRides = rides.filter((r) => {
    if (filter !== 'all' && r.source !== filter) return false;
    if (!isWithinPeriod(r.date, effectiveDatePeriod, refDate)) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return r.title.toLowerCase().includes(q) || r.subtitle.toLowerCase().includes(q);
  });

  const totalFilteredCa = filteredRides.reduce((acc, r) => acc + r.amount, 0);
  const totalFilteredKm = filteredRides.reduce((acc, r) => acc + r.km, 0);
  const avgRatioKm = totalFilteredKm > 0 ? totalFilteredCa / totalFilteredKm : 0;
  const avgKmStyle = TIER_STYLES[getKmTier(avgRatioKm, settings)];

  const filteredNotes = filteredRides
    .map((r) =>
      computeRideAverageNote({
        approachPct: r.tauxApprochePct,
        hourlyRate: r.tauxHoraire,
        kmRate: r.km > 0 ? r.amount / r.km : null,
        settings,
      }).note
    )
    .filter((n): n is number => n !== null);
  const avgFilteredNote =
    filteredNotes.length > 0
      ? filteredNotes.reduce((acc, n) => acc + n, 0) / filteredNotes.length
      : null;
  const avgNoteStyle =
    avgFilteredNote !== null
      ? TIER_STYLES[avgFilteredNote >= 7.5 ? 'vert' : avgFilteredNote >= 5 ? 'jaune' : 'rouge']
      : null;

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235143_8e292539.png"
        imageAlt="Historique et statistiques des courses VTC"
        title="Historique des courses"
        subtitle={
          <span>
            {filteredRides.length} courses · {formatEuro(totalFilteredCa)} ·{' '}
            {formatNumber(totalFilteredKm, 1)} km
            {totalFilteredKm > 0 && (
              <>
                {' · '}
                <span className={`font-mono-nums font-semibold ${avgKmStyle.text}`}>
                  {formatNumber(avgRatioKm, 2)} €/km
                </span>
              </>
            )}
            {avgFilteredNote !== null && avgNoteStyle && (
              <>
                {' · '}
                <span className={`font-mono-nums font-semibold ${avgNoteStyle.text}`}>
                  Note moy. {formatNumber(avgFilteredNote, 1)}/10
                </span>
              </>
            )}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (csvUnlocked ? setShowCsvImport(true) : openPaywall('csv_import'))}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-slate-900/75 backdrop-blur-md px-3.5 py-2.5 text-sm font-semibold text-cyan-300 hover:bg-slate-800/90 transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Importer CSV</span>
              {!csvUnlocked && <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/25 hover:bg-emerald-400 transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Ajouter une course</span>
            </button>
          </div>
        }
      />

      {/* Filtres Type + Période (Jour / Semaine / Mois / Année) + Recherche */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-grid grid-cols-5 gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
              {[
                { id: 'jour', label: 'Jour', locked: false },
                { id: 'semaine', label: 'Semaine', locked: false },
                { id: 'mois', label: 'Mois', locked: !statsUnlocked },
                { id: 'annee', label: 'Année', locked: !statsUnlocked },
                { id: 'tout', label: 'Tout', locked: !statsUnlocked },
              ].map((p) => {
                const isSelected = !p.locked && effectiveDatePeriod === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      if (p.locked) {
                        openPaywall('stats_analyse');
                        return;
                      }
                      setDatePeriod(p.id as DatePeriod);
                    }}
                    className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-lg px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{p.label}</span>
                    {p.locked && <Lock className="h-3 w-3 text-amber-500 shrink-0" />}
                  </button>
                );
              })}
            </div>

            {effectiveDatePeriod !== 'tout' && (
              <input
                type="date"
                value={refDate}
                onChange={(e) => setRefDate(e.target.value || todayIsoDate())}
                aria-label="Date de référence"
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] px-3 text-xs font-medium text-slate-700 dark:text-slate-200"
              />
            )}
            <UnlockCountdownBadge feature="stats_analyse" />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="inline-grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
              {[
                { id: 'all', label: 'Toutes' },
                { id: 'plateforme', label: 'Plateforme' },
                { id: 'privee', label: 'Privées' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id as 'all' | 'plateforme' | 'privee')}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher..."
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400"
              />
            </div>
          </div>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        ) : filteredRides.length === 0 ? (
          <div className="p-10 text-center">
            <Car className="mx-auto h-9 w-9 text-slate-400" />
            <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              Aucune course trouvée sur cette période
            </p>
            <button
              type="button"
              onClick={openAddModal}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Plus className="h-4 w-4" />
              <span>Enregistrer une course</span>
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredRides.map((ride) => {
              const ratioKm = ride.km > 0 ? ride.amount / ride.km : 0;
              const kmStyle = TIER_STYLES[getKmTier(ratioKm, settings)];
              const hourlyStyle =
                ride.tauxHoraire !== null
                  ? TIER_STYLES[getHourlyTier(ride.tauxHoraire, settings)]
                  : null;
              const approachStyle =
                ride.tauxApprochePct !== null
                  ? TIER_STYLES[getApproachTier(ride.tauxApprochePct)]
                  : null;

              const noteRes = computeRideAverageNote({
                approachPct: ride.tauxApprochePct,
                hourlyRate: ride.tauxHoraire,
                kmRate: ride.km > 0 ? ratioKm : null,
                settings,
              });
              const noteStyle = TIER_STYLES[noteRes.tier];

              return (
                <li
                  key={`${ride.source}-${ride.id}`}
                  className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 sm:px-5 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2.5 min-w-0 lg:flex-1">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                        <span className="truncate">{ride.title}</span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {ride.source === 'privee' ? 'Privée' : 'Plateforme'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {ride.subtitle} · {formatNumber(ride.km, 1)} km
                        {ride.durationMin ? ` · ${formatNumber(ride.durationMin, 0)} min` : ''} ·{' '}
                        {formatDateFr(ride.date)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 lg:hidden">
                      {noteRes.note !== null && (
                        <span
                          title={`Moyenne des taux (${noteRes.criteriaCount} critère${noteRes.criteriaCount > 1 ? 's' : ''})`}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono-nums text-xs font-bold whitespace-nowrap ${noteStyle.softBg} ${noteStyle.border} ${noteStyle.text}`}
                        >
                          <Star className="h-3 w-3 fill-current" />
                          {formatNumber(noteRes.note, 1)}/10
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteRide(ride)}
                        aria-label="Supprimer cette course"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500 transition-colors shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="grid grid-cols-4 lg:grid-cols-5 gap-1.5 sm:gap-2 w-full lg:w-[490px] xl:w-[520px]">
                      <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 px-1.5 sm:px-2.5 py-1.5 text-center">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                          Approche
                        </p>
                        <p
                          className={`mt-0.5 font-mono-nums text-[11px] sm:text-xs font-semibold whitespace-nowrap ${
                            approachStyle ? approachStyle.text : 'text-slate-400'
                          }`}
                        >
                          {ride.tauxApprochePct !== null
                            ? `${formatNumber(ride.tauxApprochePct, 1)} %`
                            : '—'}
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 px-1.5 sm:px-2.5 py-1.5 text-center">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                          Horaire
                        </p>
                        <p
                          className={`mt-0.5 font-mono-nums text-[11px] sm:text-xs font-semibold whitespace-nowrap ${
                            hourlyStyle ? hourlyStyle.text : 'text-slate-400'
                          }`}
                        >
                          {ride.tauxHoraire !== null
                            ? `${formatNumber(ride.tauxHoraire, 1)} €/h`
                            : '—'}
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 px-1.5 sm:px-2.5 py-1.5 text-center">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                          Montant
                        </p>
                        <p className={`mt-0.5 font-mono-nums text-[11px] sm:text-xs font-bold whitespace-nowrap ${kmStyle.text}`}>
                          {formatEuro(ride.amount)}
                        </p>
                      </div>

                      <div className="rounded-xl border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 px-1.5 sm:px-2.5 py-1.5 text-center">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                          €/km
                        </p>
                        <p className={`mt-0.5 font-mono-nums text-[11px] sm:text-xs font-semibold whitespace-nowrap ${ride.km > 0 ? kmStyle.text : 'text-slate-400'}`}>
                          {ride.km > 0 ? `${formatNumber(ratioKm, 2)} €` : '—'}
                        </p>
                      </div>

                      <div
                        title={`Moyenne des taux (${noteRes.criteriaCount} critère${noteRes.criteriaCount > 1 ? 's' : ''})`}
                        className={`hidden lg:block rounded-xl border px-2.5 py-1.5 text-center ${
                          noteRes.note !== null
                            ? `${noteStyle.border} ${noteStyle.softBg}`
                            : 'border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50'
                        }`}
                      >
                        <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400 truncate">
                          Note
                        </p>
                        <p
                          className={`mt-0.5 font-mono-nums text-xs font-bold whitespace-nowrap ${
                            noteRes.note !== null ? noteStyle.text : 'text-slate-400'
                          }`}
                        >
                          {noteRes.note !== null ? `${formatNumber(noteRes.note, 1)}/10` : '—'}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteRide(ride)}
                      aria-label="Supprimer cette course"
                      className="hidden lg:flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500 transition-colors shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <VtcSiteLivePromo variant="compact" />

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {rideType === 'privee' ? 'Ajouter une course privée' : 'Ajouter une course plateforme'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
              <button
                type="button"
                onClick={() => setRideType('privee')}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                  rideType === 'privee'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Course Privée
              </button>
              <button
                type="button"
                onClick={() => setRideType('plateforme')}
                className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                  rideType === 'plateforme'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Course Plateforme
              </button>
            </div>

            <form onSubmit={handleCreateRide} className="mt-4 space-y-3.5">
              {rideType === 'privee' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Libellé de la course
                    </label>
                    <input
                      type="text"
                      required
                      value={libelle}
                      onChange={(e) => setLibelle(e.target.value)}
                      placeholder="Ex: Transfert CDG - Hôtel"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Durée (min)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={dureeMin}
                      onChange={(e) => setDureeMin(e.target.value)}
                      placeholder="30"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Plateforme
                      </label>
                      <select
                        value={plateforme}
                        onChange={(e) => handlePlateformeChange(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="Uber">Uber</option>
                        <option value="Bolt">Bolt</option>
                        <option value="Heetch">Heetch</option>
                        <option value="Autre">Autre</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Durée (min)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={dureeMin}
                        onChange={(e) => setDureeMin(e.target.value)}
                        placeholder="25"
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {plateforme === 'Autre' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Nom de la plateforme
                      </label>
                      <input
                        type="text"
                        required
                        value={customPlateforme}
                        onChange={(e) => setCustomPlateforme(e.target.value)}
                        placeholder="Ex: Allocab, Marcel, G7..."
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {rideType === 'plateforme' ? 'Montant perçu (€)' : 'Montant (€)'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={montant}
                    onChange={(e) => handleMontantChange(e.target.value)}
                    placeholder="45.00"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Kilomètres
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    required
                    value={kilometres}
                    onChange={(e) => setKilometres(e.target.value)}
                    placeholder="28.5"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {rideType === 'plateforme' && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Commission (%)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="99"
                        value={commissionPct}
                        onChange={(e) => handleCommissionPctChange(e.target.value)}
                        placeholder="25"
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Montant commission (€)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={commissionEuro}
                        onChange={(e) => handleCommissionEuroChange(e.target.value)}
                        placeholder="0.00"
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                  {(Number(montant) || 0) > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Total facturé client estimé :{' '}
                      <span className="font-mono-nums font-semibold text-slate-700 dark:text-slate-200">
                        {formatEuro((Number(montant) || 0) + (Number(commissionEuro) || 0))}
                      </span>
                    </p>
                  )}
                </div>
              )}

              {rideType === 'plateforme' && (
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={depart}
                    onChange={(e) => setDepart(e.target.value)}
                    placeholder="Adresse départ"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={arrivee}
                    onChange={(e) => setArrivee(e.target.value)}
                    placeholder="Adresse arrivée"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Date de la course
                </label>
                <input
                  type="date"
                  required
                  value={dateCourse}
                  onChange={(e) => setDateCourse(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              {error && <p className="text-xs font-medium text-red-500">{error}</p>}

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
              >
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </form>
          </div>
        </div>
      )}

      {showCsvImport && (
        <CsvRideImportModal
          onClose={() => setShowCsvImport(false)}
          onImported={() => void loadRides()}
        />
      )}
    </div>
  );
};
