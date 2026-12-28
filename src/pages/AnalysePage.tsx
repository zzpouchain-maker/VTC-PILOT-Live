import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  Camera,
  CheckCircle2,
  History,
  Loader2,
  Lock,
  Radar,
  RotateCcw,
  Scan,
  Square,
  Upload,
  XCircle,
} from 'lucide-react';
import { DriverProfitInsights } from '../components/DriverProfitInsights';
import { FeatureLockCard, UnlockCountdownBadge } from '../components/FeatureLockCard';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { useAuth } from '../hooks/useAuth';
import {
  COURSE_VALIDATED_EVENT,
  isPendingDecision,
  useAutoOcrBubble,
} from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatDateTimeFr, formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import {
  getPrivateDurationMap,
  insertPrivateRideWithDuration,
  resolvePrivateRideDuration,
} from '../lib/privateRideDuration';
import { supabase } from '../lib/supabase';
import {
  evaluateTrafficRisk,
  getApproachTier,
  getHourlyTier,
  getKmTier,
  getMarginTier,
  TIER_STYLES,
} from '../lib/thresholds';
import { CourseAnalyse, CoursePlateforme, CoursePrivee } from '../types/vtc';

type HistoryPeriod = 'jour' | 'semaine' | 'mois' | 'annee' | 'tout';
type DecisionFilter = 'all' | 'ACCEPTEE' | 'REFUSEE' | 'EN ATTENTE';
type ChartMetric = 'euro_km' | 'euro_heure' | 'approche';

function isAnalysisInPeriod(createdAt: string | undefined, period: HistoryPeriod): boolean {
  if (period === 'tout') return true;
  if (!createdAt) return false;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return false;

  const now = new Date();
  if (period === 'jour') {
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }
  if (period === 'semaine') {
    const dayOfWeek = (now.getDay() + 6) % 7;
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - dayOfWeek);
    startOfWeek.setHours(0, 0, 0, 0);
    return d >= startOfWeek;
  }
  if (period === 'mois') {
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }
  if (period === 'annee') {
    return d.getFullYear() === now.getFullYear();
  }
  return true;
}

function getEffectiveEuroKm(a: CourseAnalyse): number {
  if (a.euro_km_previsionnel != null && Number(a.euro_km_previsionnel) > 0) {
    return Number(a.euro_km_previsionnel);
  }
  const p = Number(a.prix_annonce || 0);
  const km = Number(a.distance_totale_km || 0);
  return km > 0 ? p / km : 0;
}

function getEffectiveEuroHeure(a: CourseAnalyse): number {
  if (a.euro_heure_previsionnel != null && Number(a.euro_heure_previsionnel) > 0) {
    return Number(a.euro_heure_previsionnel);
  }
  const p = Number(a.prix_annonce || 0);
  const min = Number(a.temps_total_min || 0);
  return min > 0 ? p / (min / 60) : 0;
}

export const AnalysePage: React.FC = () => {
  const { user } = useAuth();
  const { settings, computeCourseEconomics } = useDriverSettings();
  const { isFeatureUnlocked, getOcrQuotaStatus, openPaywall } = useEntitlements();
  const ocrUnlocked = isFeatureUnlocked('ocr_bulle');
  const ocrQuota = getOcrQuotaStatus('ocr_bulle');
  const canScanOcrNow = ocrUnlocked && !ocrQuota.exhausted;
  const statsUnlocked = isFeatureUnlocked('stats_analyse');
  const {
    isNativeBubbleSupported,
    isScreenScanSupported,
    isScreenScanning,
    isAnalyzingFrame,
    scanStatusText,
    scanError,
    startScreenScan,
    stopScreenScan,
    triggerManualScreenCapture,
    openQuickFileScan,
    scanFile,
    acceptOffer,
    refuseOffer,
    showOfferInBubble,
    pendingOffers,
  } = useAutoOcrBubble();

  const [activeMode, setActiveMode] = useState<'ocr' | 'manual'>('ocr');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [currentAnalysis, setCurrentAnalysis] = useState<CourseAnalyse | null>(null);
  const [decisionSaving, setDecisionSaving] = useState(false);
  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);
  const [history, setHistory] = useState<CourseAnalyse[]>([]);
  const [manualPlatCourses, setManualPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  // History & chart filters
  const [historyPeriod, setHistoryPeriod] = useState<HistoryPeriod>('tout');
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('euro_km');

  // Manual instant calculator state
  const [platform, setPlatform] = useState('Uber');
  const [customPlatform, setCustomPlatform] = useState('');
  const [prix, setPrix] = useState('24');
  const [distanceKm, setDistanceKm] = useState('14');
  const [dureeMin, setDureeMin] = useState('26');
  const [depart, setDepart] = useState('');
  const [arrivee, setArrivee] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const topSectionRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = useCallback(async () => {
    if (!user) return;
    setHistoryLoading(true);
    try {
      const [analyseRes, manualRes, privRes] = await Promise.all([
        supabase
          .from('course_analyse')
          .select('*')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(300),
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .is('course_analyse_id', null)
          .order('date_course', { ascending: false })
          .limit(300),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(300),
      ]);
      if (analyseRes.data) {
        setHistory(analyseRes.data as CourseAnalyse[]);
      }
      if (manualRes.data) {
        setManualPlatCourses(manualRes.data as CoursePlateforme[]);
      }
      if (privRes.data) {
        setPrivCourses(privRes.data as CoursePrivee[]);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadHistory();
    const onValidated = () => {
      loadHistory();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onValidated);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onValidated);
    };
  }, [loadHistory]);

  const handleImageFile = async (file: File) => {
    if (!user) return;
    if (!ocrUnlocked || getOcrQuotaStatus('ocr_bulle').exhausted) {
      openPaywall('ocr_bulle');
      return;
    }
    setOcrError(null);
    setDecisionMessage(null);
    setOcrLoading(true);
    setCurrentAnalysis(null);

    try {
      const result = await scanFile(file, { autoBackground: false });
      if (result) {
        setCurrentAnalysis(result);
      }
      loadHistory();
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : "Erreur lors de l'analyse OCR");
    } finally {
      setOcrLoading(false);
    }
  };

  const handleDecision = async (decision: 'ACCEPTEE' | 'REFUSEE') => {
    if (!user || !currentAnalysis) return;
    setDecisionSaving(true);
    setDecisionMessage(null);
    setOcrError(null);
    try {
      const ok =
        decision === 'ACCEPTEE'
          ? await acceptOffer(currentAnalysis)
          : await refuseOffer(currentAnalysis);

      if (ok) {
        setDecisionMessage(
          decision === 'ACCEPTEE'
            ? 'Course acceptée et enregistrée dans vos chiffres.'
            : 'Course refusée — non affichée dans vos courses.'
        );
        setCurrentAnalysis((prev) => (prev ? { ...prev, decision_chauffeur: decision } : null));
        loadHistory();
      }
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : 'Erreur lors de la validation');
    } finally {
      setDecisionSaving(false);
    }
  };

  const handleResumeAnalysis = (item: CourseAnalyse, openInCalculator = false) => {
    setOcrError(null);
    setDecisionMessage(
      openInCalculator
        ? `Analyse reprise dans le calculateur (${item.plateforme || 'Offre'}).`
        : `Analyse reprise depuis l'historique (${item.plateforme || 'Offre'}).`
    );

    if (openInCalculator) {
      const plat = item.plateforme?.trim() || 'Uber';
      const normalizedPlat = ['Uber', 'Bolt', 'Heetch', 'Privée'].includes(plat) ? plat : 'Autre';
      setPlatform(normalizedPlat);
      setPrix(item.prix_annonce != null ? String(item.prix_annonce) : '0');
      setDistanceKm(item.distance_totale_km != null ? String(item.distance_totale_km) : '0');
      setDureeMin(item.temps_total_min != null ? String(item.temps_total_min) : '15');
      setDepart(item.adresse_depart || '');
      setArrivee(item.adresse_arrivee || '');
      setActiveMode('manual');
    } else {
      setCurrentAnalysis(item);
      setActiveMode('ocr');
    }

    topSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const effectiveManualPlatform =
    platform === 'Autre' ? customPlatform.trim() || 'Autre' : platform;

  const manualEco = computeCourseEconomics({
    prix: Number(prix) || 0,
    distanceKm: Number(distanceKm) || 0,
    dureeMin: Number(dureeMin) || 0,
    platform: effectiveManualPlatform,
    isPrivate: platform === 'Privée',
  });

  const handleSaveManualCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingManual(true);
    setDecisionMessage(null);
    setOcrError(null);

    try {
      const nowIso = new Date().toISOString();
      if (platform === 'Privée') {
        await insertPrivateRideWithDuration(
          {
            user_id: user.id,
            libelle: depart && arrivee ? `${depart} → ${arrivee}` : 'Course privée calculée',
            montant_ttc: Number(prix) || 0,
            kilometres: Number(distanceKm) || 0,
            prix_carburant: settings.prixCarburant,
            consommation: settings.consommation,
            date_course: nowIso,
          },
          Number(dureeMin) || 0
        );
      } else {
        const { error } = await supabase.from('courses').insert({
          user_id: user.id,
          date_course: nowIso,
          ca_brut: Number(prix) || 0,
          heures: Number(dureeMin) || 0,
          kilometres: Number(distanceKm) || 0,
          prix_carburant: settings.prixCarburant,
          consommation: settings.consommation,
          plateforme: effectiveManualPlatform,
          adresse_depart: depart || null,
          adresse_arrivee: arrivee || null,
        });
        if (error) throw error;
      }
      setDecisionMessage('Course enregistrée dans Supabase.');
      setDepart('');
      setArrivee('');
      setCustomPlatform('');
      loadHistory();
      window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
    } catch (err) {
      setOcrError(err instanceof Error ? err.message : "Erreur d'enregistrement");
    } finally {
      setSavingManual(false);
    }
  };

  // Available platforms from history + manual platform courses + private rides
  const availablePlatforms = useMemo(() => {
    const set = new Set<string>();
    history.forEach((item) => {
      const p = item.plateforme?.trim();
      if (!p) return;
      if (/^priv/i.test(p)) {
        set.add('Courses privées');
      } else {
        set.add(p);
      }
    });
    manualPlatCourses.forEach((c) => {
      const p = c.plateforme?.trim();
      if (p) set.add(p);
    });
    if (privCourses.length > 0) {
      set.add('Courses privées');
    }
    return Array.from(set).sort();
  }, [history, manualPlatCourses, privCourses]);

  // Filtered history
  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (!isAnalysisInPeriod(item.created_at, historyPeriod)) return false;
      if (decisionFilter !== 'all') {
        const dec = (item.decision_chauffeur || 'EN ATTENTE').toUpperCase();
        if (dec !== decisionFilter) return false;
      }
      if (platformFilter !== 'all') {
        const raw = (item.plateforme || '').trim();
        const normalized = /^priv/i.test(raw) ? 'Courses privées' : raw;
        if (normalized !== platformFilter) return false;
      }
      return true;
    });
  }, [history, historyPeriod, decisionFilter, platformFilter]);

  // Filtered manual platform courses (considered ACCEPTEE / realized rides)
  const filteredManualPlatCourses = useMemo(() => {
    if (decisionFilter !== 'all' && decisionFilter !== 'ACCEPTEE') return [];
    return manualPlatCourses.filter((c) => {
      if (!isAnalysisInPeriod(c.date_course || c.created_at, historyPeriod)) return false;
      if (platformFilter !== 'all') {
        if ((c.plateforme || 'Autre').trim() !== platformFilter) return false;
      }
      return Number(c.ca_brut || 0) > 0 || Number(c.kilometres || 0) > 0;
    });
  }, [manualPlatCourses, historyPeriod, decisionFilter, platformFilter]);

  // Filtered private courses (shown in Moyennes par plateforme as "Courses privées")
  const filteredPrivCourses = useMemo(() => {
    if (decisionFilter !== 'all' && decisionFilter !== 'ACCEPTEE') return [];
    if (platformFilter !== 'all' && platformFilter !== 'Courses privées') return [];
    return privCourses.filter((c) => {
      if (!isAnalysisInPeriod(c.date_course || c.created_at, historyPeriod)) return false;
      return Number(c.montant_ttc || 0) > 0 || Number(c.kilometres || 0) > 0;
    });
  }, [privCourses, historyPeriod, decisionFilter, platformFilter]);

  // Average stats & chart series from filteredHistory
  const stats = useMemo(() => {
    const valid = filteredHistory.filter(
      (a) => Number(a.prix_annonce || 0) > 0 || getEffectiveEuroKm(a) > 0
    );

    const count = valid.length;
    const sumPrix = valid.reduce((acc, a) => acc + Number(a.prix_annonce || 0), 0);
    const sumKm = valid.reduce((acc, a) => acc + Number(a.distance_totale_km || 0), 0);
    const kmValues = valid.map(getEffectiveEuroKm).filter((v) => v > 0);
    const hrValues = valid.map(getEffectiveEuroHeure).filter((v) => v > 0);
    const appValues = valid
      .map((a) => (a.score_approche_pct_calc != null ? Number(a.score_approche_pct_calc) : null))
      .filter((v): v is number => v !== null && v >= 0);

    const avgEuroKm =
      kmValues.length > 0 ? kmValues.reduce((s, v) => s + v, 0) / kmValues.length : 0;
    const avgEuroHeure =
      hrValues.length > 0 ? hrValues.reduce((s, v) => s + v, 0) / hrValues.length : 0;
    const avgApproche =
      appValues.length > 0 ? appValues.reduce((s, v) => s + v, 0) / appValues.length : null;
    const avgPrix = count > 0 ? sumPrix / count : 0;
    const avgKm = count > 0 ? sumKm / count : 0;

    let acceptees = 0;
    let refusees = 0;
    let enAttente = 0;
    let tierVert = 0;
    let tierJaune = 0;
    let tierRouge = 0;

    valid.forEach((a) => {
      const dec = (a.decision_chauffeur || 'EN ATTENTE').toUpperCase();
      if (dec === 'ACCEPTEE') acceptees += 1;
      else if (dec === 'REFUSEE') refusees += 1;
      else enAttente += 1;

      const t = getKmTier(getEffectiveEuroKm(a), settings);
      if (t === 'vert') tierVert += 1;
      else if (t === 'jaune') tierJaune += 1;
      else tierRouge += 1;
    });

    const decidedCount = acceptees + refusees;
    const acceptanceRate = decidedCount > 0 ? (acceptees / decidedCount) * 100 : 0;

    // Group by day (last 10 days with analyses)
    const byDayMap = new Map<
      string,
      {
        dayKey: string;
        label: string;
        items: CourseAnalyse[];
      }
    >();

    valid.forEach((a) => {
      const rawDate = a.created_at || todayIsoDate();
      const d = new Date(rawDate);
      if (Number.isNaN(d.getTime())) return;
      const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
      const existing = byDayMap.get(dayKey);
      if (existing) {
        existing.items.push(a);
      } else {
        byDayMap.set(dayKey, { dayKey, label, items: [a] });
      }
    });

    const dailyAverages = Array.from(byDayMap.values())
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
      .slice(-12)
      .map((entry) => {
        const kms = entry.items.map(getEffectiveEuroKm).filter((v) => v > 0);
        const hrs = entry.items.map(getEffectiveEuroHeure).filter((v) => v > 0);
        const apps = entry.items
          .map((a) => (a.score_approche_pct_calc != null ? Number(a.score_approche_pct_calc) : null))
          .filter((v): v is number => v !== null && v >= 0);

        return {
          dayKey: entry.dayKey,
          label: entry.label,
          count: entry.items.length,
          avgKm: kms.length > 0 ? kms.reduce((s, v) => s + v, 0) / kms.length : 0,
          avgHeure: hrs.length > 0 ? hrs.reduce((s, v) => s + v, 0) / hrs.length : 0,
          avgApproche: apps.length > 0 ? apps.reduce((s, v) => s + v, 0) / apps.length : 0,
        };
      });

    // Group by platform (OCR analysed offers + manually entered platform rides + private rides)
    const byPlatMap = new Map<
      string,
      Array<{ euroKm: number; euroHeure: number; approche: number | null }>
    >();

    valid.forEach((a) => {
      const raw = a.plateforme?.trim() || 'Autre';
      const p = /^priv/i.test(raw) ? 'Courses privées' : raw;
      const arr = byPlatMap.get(p) || [];
      arr.push({
        euroKm: getEffectiveEuroKm(a),
        euroHeure: getEffectiveEuroHeure(a),
        approche:
          a.score_approche_pct_calc != null ? Number(a.score_approche_pct_calc) : null,
      });
      byPlatMap.set(p, arr);
    });

    filteredManualPlatCourses.forEach((c) => {
      const p = c.plateforme?.trim() || 'Autre';
      const ca = Number(c.ca_brut || 0);
      const km = Number(c.kilometres || 0);
      const min = Number(c.heures || 0);
      const arr = byPlatMap.get(p) || [];
      arr.push({
        euroKm: km > 0 ? ca / km : 0,
        euroHeure: min > 0 ? ca / (min / 60) : 0,
        approche: null,
      });
      byPlatMap.set(p, arr);
    });

    const storedPrivDurations = getPrivateDurationMap(user?.id);
    filteredPrivCourses.forEach((c) => {
      const ca = Number(c.montant_ttc || 0);
      const km = Number(c.kilometres || 0);
      const min = resolvePrivateRideDuration(c, storedPrivDurations);
      const arr = byPlatMap.get('Courses privées') || [];
      arr.push({
        euroKm: km > 0 ? ca / km : 0,
        euroHeure: min > 0 ? ca / (min / 60) : 0,
        approche: null,
      });
      byPlatMap.set('Courses privées', arr);
    });

    const platformStats = Array.from(byPlatMap.entries())
      .map(([plat, items]) => {
        const kms = items.map((x) => x.euroKm).filter((v) => v > 0);
        const hrs = items.map((x) => x.euroHeure).filter((v) => v > 0);
        const apps = items
          .map((x) => x.approche)
          .filter((v): v is number => v !== null && v >= 0);

        return {
          platform: plat,
          count: items.length,
          avgKm: kms.length > 0 ? kms.reduce((s, v) => s + v, 0) / kms.length : 0,
          avgHeure: hrs.length > 0 ? hrs.reduce((s, v) => s + v, 0) / hrs.length : 0,
          avgApproche: apps.length > 0 ? apps.reduce((s, v) => s + v, 0) / apps.length : null,
        };
      })
      .sort((a, b) => b.count - a.count);

    return {
      count,
      avgEuroKm,
      avgEuroHeure,
      avgApproche,
      avgPrix,
      avgKm,
      acceptees,
      refusees,
      enAttente,
      acceptanceRate,
      tierVert,
      tierJaune,
      tierRouge,
      dailyAverages,
      platformStats,
    };
  }, [filteredHistory, filteredManualPlatCourses, filteredPrivCourses, settings, user?.id]);

  const renderVerdictBadge = (euroKm: number) => {
    if (euroKm >= settings.seuilVert) {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" />
          Course rentable
        </span>
      );
    }
    if (euroKm < settings.seuilRouge) {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 dark:text-red-400">
          <XCircle className="h-4 w-4" />
          Course sous le seuil
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-600 dark:text-amber-400">
        <AlertTriangle className="h-4 w-4" />
        Rentabilité moyenne
      </span>
    );
  };

  const avgKmStyle = TIER_STYLES[getKmTier(stats.avgEuroKm, settings)];
  const avgHrStyle = TIER_STYLES[getHourlyTier(stats.avgEuroHeure, settings)];
  const avgAppStyle =
    stats.avgApproche !== null ? TIER_STYLES[getApproachTier(stats.avgApproche)] : null;

  const chartValues = stats.dailyAverages.map((d) =>
    chartMetric === 'euro_km'
      ? d.avgKm
      : chartMetric === 'euro_heure'
        ? d.avgHeure
        : d.avgApproche
  );
  const chartMax = Math.max(
    chartMetric === 'euro_km'
      ? settings.seuilVert * 1.25
      : chartMetric === 'euro_heure'
        ? settings.seuilRentabilite * 1.25
        : 45,
    ...chartValues,
    1
  );

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235122_e5b143ec.png"
        imageAlt="Analyse de course Uber, Bolt et Heetch en temps réel"
        title="Analyse de course en temps réel"
        subtitle="Consultez vos moyennes, scannez une proposition et reprenez vos analyses passées."
        actions={
          <div className="inline-grid grid-cols-2 gap-1 rounded-xl border border-white/15 bg-slate-950/75 backdrop-blur-md p-1">
            <button
              type="button"
              onClick={() => setActiveMode('ocr')}
              className={`min-h-[40px] inline-flex items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeMode === 'ocr'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Scan OCR</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveMode('manual')}
              className={`min-h-[40px] inline-flex items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeMode === 'manual'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              <Calculator className="h-3.5 w-3.5" />
              <span>Calculateur</span>
            </button>
          </div>
        }
      />

      {ocrError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600 dark:text-red-300">
          {ocrError}
        </div>
      )}

      {decisionMessage && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {decisionMessage}
        </div>
      )}

      {/* Statistiques & Graphiques moyens en haut selon l'historique */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 text-emerald-500" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Statistiques & Graphiques moyens
                </h2>
                <UnlockCountdownBadge feature="stats_analyse" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Calculés automatiquement sur {stats.count} offre{stats.count > 1 ? 's' : ''} analysée
                {stats.count > 1 ? 's' : ''}
              </p>
            </div>
          </div>

          {statsUnlocked && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-grid grid-cols-5 gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-1">
              {[
                { id: 'jour', label: 'Jour' },
                { id: 'semaine', label: 'Sem.' },
                { id: 'mois', label: 'Mois' },
                { id: 'annee', label: 'Année' },
                { id: 'tout', label: 'Tout' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setHistoryPeriod(p.id as HistoryPeriod)}
                  className={`min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    historyPeriod === p.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <select
              value={decisionFilter}
              onChange={(e) => setDecisionFilter(e.target.value as DecisionFilter)}
              aria-label="Filtrer par décision"
              className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <option value="all">Toutes décisions</option>
              <option value="ACCEPTEE">Acceptées</option>
              <option value="REFUSEE">Refusées</option>
              <option value="EN ATTENTE">En attente</option>
            </select>

            {availablePlatforms.length > 0 && (
              <select
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value)}
                aria-label="Filtrer par plateforme"
                className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="all">Toutes plateformes</option>
                {availablePlatforms.map((plat) => (
                  <option key={plat} value={plat}>
                    {plat}
                  </option>
                ))}
              </select>
            )}
          </div>
          )}
        </div>

        {!statsUnlocked ? (
          <FeatureLockCard feature="stats_analyse" compact />
        ) : (
        <>

        {/* KPIs moyens */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className={`rounded-xl border ${avgKmStyle.border} ${avgKmStyle.softBg} p-4`}>
            <p className="text-xs text-slate-500 dark:text-slate-400">Moyenne €/km</p>
            <p className={`mt-1.5 font-mono-nums text-2xl font-bold ${avgKmStyle.text}`}>
              {formatNumber(stats.avgEuroKm, 2)} €/km
            </p>
          </div>

          <div className={`rounded-xl border ${avgHrStyle.border} ${avgHrStyle.softBg} p-4`}>
            <p className="text-xs text-slate-500 dark:text-slate-400">Moyenne €/h</p>
            <p className={`mt-1.5 font-mono-nums text-2xl font-bold ${avgHrStyle.text}`}>
              {formatNumber(stats.avgEuroHeure, 2)} €/h
            </p>
          </div>

          <div
            className={`rounded-xl border ${
              avgAppStyle
                ? `${avgAppStyle.border} ${avgAppStyle.softBg}`
                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
            } p-4`}
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Approche moyenne</p>
            <p
              className={`mt-1.5 font-mono-nums text-2xl font-bold ${
                avgAppStyle ? avgAppStyle.text : 'text-slate-400'
              }`}
            >
              {stats.avgApproche !== null ? `${formatNumber(stats.avgApproche, 1)} %` : '—'}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Offre moyenne</p>
            <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
              {formatEuro(stats.avgPrix)}
            </p>
            <p className="mt-0.5 font-mono-nums text-xs text-slate-500 dark:text-slate-400">
              {formatNumber(stats.avgKm, 1)} km · Acceptation {formatNumber(stats.acceptanceRate, 0)}%
            </p>
          </div>
        </div>

        {/* Graphiques moyens */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Graphique évolution journalière moyenne */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/45 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Évolution moyenne par jour
              </h3>
              <div className="inline-grid grid-cols-3 gap-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 p-0.5">
                {[
                  { id: 'euro_km', label: '€/km' },
                  { id: 'euro_heure', label: '€/h' },
                  { id: 'approche', label: 'Approche %' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setChartMetric(m.id as ChartMetric)}
                    className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                      chartMetric === m.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {stats.dailyAverages.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Pas encore assez de données sur cette période pour tracer le graphique.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="relative h-48 flex items-end gap-2 pt-6 pb-1 px-1 border-b border-slate-200 dark:border-slate-800">
                  {(() => {
                    const targetVal =
                      chartMetric === 'euro_km'
                        ? settings.seuilVert
                        : chartMetric === 'euro_heure'
                          ? settings.seuilRentabilite
                          : 20;
                    const lineBottomPct = Math.min(95, Math.max(5, (targetVal / chartMax) * 100));
                    return (
                      <div
                        className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-emerald-500/70"
                        style={{ bottom: `${lineBottomPct}%` }}
                      >
                        <span className="absolute -top-4 right-1 font-mono-nums text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          Seuil {formatNumber(targetVal, chartMetric === 'euro_km' ? 2 : 0)}
                          {chartMetric === 'euro_km'
                            ? ' €/km'
                            : chartMetric === 'euro_heure'
                              ? ' €/h'
                              : '%'}
                        </span>
                      </div>
                    );
                  })()}

                  {stats.dailyAverages.map((day) => {
                    const val =
                      chartMetric === 'euro_km'
                        ? day.avgKm
                        : chartMetric === 'euro_heure'
                          ? day.avgHeure
                          : day.avgApproche;
                    const heightPct = Math.max(6, Math.min(100, (val / chartMax) * 100));
                    const tier =
                      chartMetric === 'euro_km'
                        ? getKmTier(val, settings)
                        : chartMetric === 'euro_heure'
                          ? getHourlyTier(val, settings)
                          : getApproachTier(val);
                    const style = TIER_STYLES[tier];

                    return (
                      <div
                        key={day.dayKey}
                        className="flex-1 min-w-[20px] h-full flex flex-col items-center justify-end gap-1"
                        title={`${day.label} (${day.count} offres) : ${formatNumber(val, 2)}`}
                      >
                        <span className={`font-mono-nums text-[10px] font-bold ${style.text}`}>
                          {formatNumber(val, chartMetric === 'euro_km' ? 2 : 0)}
                        </span>
                        <div
                          className={`w-full max-w-[34px] rounded-t-lg transition-all duration-300 ${style.bg}`}
                          style={{ height: `${heightPct}%` }}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex gap-2 px-1">
                  {stats.dailyAverages.map((day) => (
                    <div key={day.dayKey} className="flex-1 text-center">
                      <p className="font-mono-nums text-[10px] text-slate-500 dark:text-slate-400">
                        {day.label}
                      </p>
                      <p className="font-mono-nums text-[9px] text-slate-400">({day.count})</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Graphique comparatif par plateforme + répartition Vert / Jaune / Rouge */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/45 p-4 sm:p-5 space-y-5">
            <div className="space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Moyennes par plateforme
              </h3>

              {stats.platformStats.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Aucune plateforme analysée sur cette période.
                </p>
              ) : (
                <div className="space-y-3">
                  {stats.platformStats.map((p) => {
                    const pKmStyle = TIER_STYLES[getKmTier(p.avgKm, settings)];
                    const pHrStyle = TIER_STYLES[getHourlyTier(p.avgHeure, settings)];
                    const widthPct = Math.min(
                      100,
                      Math.max(8, (p.avgKm / Math.max(settings.seuilVert * 1.4, 2)) * 100)
                    );

                    return (
                      <div key={p.platform} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {p.platform}{' '}
                            <span className="font-normal text-slate-500">({p.count})</span>
                          </span>
                          <div className="flex items-center gap-3 font-mono-nums font-semibold">
                            <span className={pKmStyle.text}>{formatNumber(p.avgKm, 2)} €/km</span>
                            <span className={pHrStyle.text}>{formatNumber(p.avgHeure, 1)} €/h</span>
                            {p.avgApproche !== null && (
                              <span
                                className={
                                  TIER_STYLES[getApproachTier(p.avgApproche)].text
                                }
                              >
                                App. {formatNumber(p.avgApproche, 0)}%
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${pKmStyle.bg}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Qualité des offres analysées
                </span>
                <span className="font-mono-nums text-slate-500 dark:text-slate-400">
                  {stats.acceptees} acc. · {stats.refusees} ref. · {stats.enAttente} att.
                </span>
              </div>

              {stats.count > 0 && (
                <>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    {stats.tierVert > 0 && (
                      <div
                        className="bg-emerald-500 h-full"
                        style={{ width: `${(stats.tierVert / stats.count) * 100}%` }}
                      />
                    )}
                    {stats.tierJaune > 0 && (
                      <div
                        className="bg-amber-400 h-full"
                        style={{ width: `${(stats.tierJaune / stats.count) * 100}%` }}
                      />
                    )}
                    {stats.tierRouge > 0 && (
                      <div
                        className="bg-red-500 h-full"
                        style={{ width: `${(stats.tierRouge / stats.count) * 100}%` }}
                      />
                    )}
                  </div>
                  <div className="flex justify-between font-mono-nums text-[11px] font-semibold">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Rentables : {stats.tierVert} ({formatNumber((stats.tierVert / stats.count) * 100, 0)}%)
                    </span>
                    <span className="text-amber-600 dark:text-amber-400">
                      Moyennes : {stats.tierJaune} ({formatNumber((stats.tierJaune / stats.count) * 100, 0)}%)
                    </span>
                    <span className="text-red-600 dark:text-red-400">
                      Sous seuil : {stats.tierRouge} ({formatNumber((stats.tierRouge / stats.count) * 100, 0)}%)
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
        </>
        )}
      </section>

      <DriverProfitInsights />

      {/* Bloc principal : Scan OCR ou Calculateur + Historique cliquable */}
      <div ref={topSectionRef}>
      {activeMode === 'ocr' ? (
        <div className="space-y-6">
          {/* Scan écran automatique & Bulle flottante */}
          <section className="rounded-2xl border border-cyan-500/30 bg-white dark:bg-[#111C33] p-5 sm:p-6">
            {!ocrUnlocked ? (
              <FeatureLockCard
                feature="ocr_bulle"
                compact
              />
            ) : (
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Radar
                      className={`h-5 w-5 ${
                        isScreenScanning ? 'text-cyan-400 animate-pulse' : 'text-emerald-500'
                      }`}
                    />
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      Scan écran automatique & Bulle flottante
                    </h2>
                    <UnlockCountdownBadge feature="ocr_bulle" />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
                    {isNativeBubbleSupported
                      ? "Activez la bulle flottante VTC-Profit Live : une pastille reste visible par-dessus Uber, Bolt et Heetch pour analyser chaque course en 1 toucher."
                      : isScreenScanSupported
                        ? "Activez la lecture automatique d'écran : dès qu'une offre Uber, Bolt ou Heetch apparaît, la bulle radar VTC-Profit s'ouvre automatiquement."
                        : "Sur téléphone, un navigateur web ne peut pas lire l'écran d'Uber ou Bolt en arrière-plan par sécurité Android. Testez en appuyant sur « Scanner une capture » ou en partageant votre copie d'écran vers VTC-Profit Live (app installée) : la bulle s'ouvre aussitôt."}
                  </p>
                  {(scanStatusText || scanError) && (
                    <p
                      className={`text-xs font-medium pt-1 ${
                        scanError
                          ? 'text-red-500 dark:text-red-400'
                          : 'text-cyan-600 dark:text-cyan-400'
                      }`}
                    >
                      {scanError || scanStatusText}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {isScreenScanning ? (
                    <>
                      {!isNativeBubbleSupported && (
                        <button
                          type="button"
                          disabled={isAnalyzingFrame}
                          onClick={() => triggerManualScreenCapture()}
                          className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-50"
                        >
                          <Scan className="h-4 w-4" />
                          <span>{isAnalyzingFrame ? 'Lecture...' : 'Capturer maintenant'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={stopScreenScan}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        <Square className="h-4 w-4" />
                        <span>{isNativeBubbleSupported ? 'Arrêter la bulle' : 'Arrêter veille'}</span>
                      </button>
                    </>
                  ) : isScreenScanSupported ? (
                    <button
                      type="button"
                      onClick={() => startScreenScan()}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
                    >
                      <Radar className="h-4 w-4" />
                      <span>
                        {isNativeBubbleSupported
                          ? 'Activer la bulle flottante'
                          : 'Activer la lecture écran auto'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isAnalyzingFrame}
                      onClick={openQuickFileScan}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 transition-colors"
                    >
                      <Upload className="h-4 w-4" />
                      <span>{isAnalyzingFrame ? 'Analyse...' : 'Scanner une capture'}</span>
                    </button>
                  )}

                  {pendingOffers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => showOfferInBubble(pendingOffers[0])}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                    >
                      <span>Ouvrir bulle ({pendingOffers.length})</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Importer ou photographier une offre
              </h2>
              {ocrUnlocked ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <UnlockCountdownBadge feature="ocr_bulle" />
                  {!ocrQuota.unlimited && (
                    <span
                      className={`rounded border px-2 py-0.5 font-mono-nums text-[10px] font-bold ${
                        ocrQuota.exhausted
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                      }`}
                    >
                      {ocrQuota.remaining}/{ocrQuota.limit} scan{ocrQuota.limit > 1 ? 's' : ''} / jour
                    </span>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openPaywall('ocr_bulle')}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-300 hover:bg-amber-500/20"
                >
                  <Lock className="h-3 w-3" />
                  <span>Débloquer OCR</span>
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Capture manuelle, collage presse-papiers (<kbd className="font-mono">Ctrl+V</kbd>) ou photo directe vers <code className="font-mono">analyse-course</code>.
            </p>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageFile(file);
                e.target.value = '';
              }}
            />

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageFile(file);
                e.target.value = '';
              }}
            />

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={ocrLoading}
                onClick={() =>
                  canScanOcrNow ? cameraInputRef.current?.click() : openPaywall('ocr_bulle')
                }
                className={`min-h-[54px] flex items-center justify-center gap-2.5 rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${
                  canScanOcrNow
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60'
                    : 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                }`}
              >
                {canScanOcrNow ? <Camera className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
                <span>Prendre en photo</span>
              </button>

              <button
                type="button"
                disabled={ocrLoading}
                onClick={() =>
                  canScanOcrNow ? fileInputRef.current?.click() : openPaywall('ocr_bulle')
                }
                className={`min-h-[54px] flex items-center justify-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${
                  canScanOcrNow
                    ? 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                }`}
              >
                {canScanOcrNow ? <Upload className="h-5 w-5" /> : <Lock className="h-4 w-4" />}
                <span>Choisir une capture</span>
              </button>
            </div>

            {ocrLoading && (
              <div className="mt-6 flex items-center gap-3 rounded-xl bg-slate-100 dark:bg-slate-900/70 p-4 text-sm text-slate-700 dark:text-slate-200">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-500 shrink-0" />
                <span>Analyse OCR en cours... Extraction du tarif, distance et durée.</span>
              </div>
            )}

            {currentAnalysis && (() => {
              const effKm = getEffectiveEuroKm(currentAnalysis);
              const effHr = getEffectiveEuroHeure(currentAnalysis);
              const effApp =
                currentAnalysis.score_approche_pct_calc != null
                  ? Number(currentAnalysis.score_approche_pct_calc)
                  : null;
              return (
                <div className="mt-6 space-y-4 border-t border-slate-100 dark:border-slate-800 pt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        {currentAnalysis.plateforme || 'Plateforme détectée'} ·{' '}
                        {currentAnalysis.decision_chauffeur || 'EN ATTENTE'}
                      </span>
                      {currentAnalysis.created_at && (
                        <p className="text-[11px] text-slate-400">
                          {formatDateTimeFr(currentAnalysis.created_at)}
                        </p>
                      )}
                    </div>
                    {renderVerdictBadge(effKm)}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Prix annoncé</p>
                      <p className="mt-1 font-mono-nums text-lg font-bold text-slate-900 dark:text-white">
                        {formatEuro(currentAnalysis.prix_annonce)}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Taux €/km</p>
                      <p
                        className={`mt-1 font-mono-nums text-lg font-bold ${
                          TIER_STYLES[getKmTier(effKm, settings)].text
                        }`}
                      >
                        {formatNumber(effKm, 2)} €/km
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Taux €/h</p>
                      <p
                        className={`mt-1 font-mono-nums text-lg font-bold ${
                          TIER_STYLES[getHourlyTier(effHr, settings)].text
                        }`}
                      >
                        {formatNumber(effHr, 2)} €/h
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Approche</p>
                      <p
                        className={`mt-1 font-mono-nums text-lg font-bold ${
                          effApp !== null
                            ? TIER_STYLES[getApproachTier(effApp)].text
                            : 'text-slate-400'
                        }`}
                      >
                        {effApp !== null ? `${formatNumber(effApp, 1)} %` : '—'}
                      </p>
                    </div>
                    <div className="col-span-2 sm:col-span-2 rounded-xl bg-slate-50 dark:bg-slate-900/70 p-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Distance / Durée annoncée
                      </p>
                      <p className="mt-1 font-mono-nums text-base font-semibold text-slate-900 dark:text-white">
                        {formatNumber(currentAnalysis.distance_totale_km, 1)} km ·{' '}
                        {formatNumber(currentAnalysis.temps_total_min)} min
                      </p>
                      {(() => {
                        const traffic = evaluateTrafficRisk({
                          platformMin: currentAnalysis.temps_total_min,
                          realMin: currentAnalysis.google_temps_min,
                          prix: currentAnalysis.prix_annonce,
                          settings,
                        });
                        if (!traffic.hasComparison || traffic.realMin === null) return null;
                        return (
                          <p
                            className={`mt-1 inline-flex flex-wrap items-center gap-1 text-[11px] font-semibold ${
                              traffic.level === 'bouchons_forts'
                                ? 'text-red-500 dark:text-red-400'
                                : traffic.level === 'bouchons_moderes'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {traffic.isRisk && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
                            <span>
                              {traffic.level === 'bouchons_forts'
                                ? 'Bouchons forts'
                                : traffic.level === 'bouchons_moderes'
                                  ? 'Risque bouchons'
                                  : 'Trafic fluide'}{' '}
                              · Réel {formatNumber(traffic.realMin, 0)} min (
                              {traffic.deltaMin >= 0 ? '+' : ''}
                              {formatNumber(traffic.deltaMin, 0)} min /{' '}
                              {traffic.deltaPct >= 0 ? '+' : ''}
                              {formatNumber(traffic.deltaPct, 0)}%)
                            </span>
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {(currentAnalysis.adresse_depart || currentAnalysis.adresse_arrivee) && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {currentAnalysis.adresse_depart || 'Départ'} →{' '}
                      {currentAnalysis.adresse_arrivee || 'Arrivée'}
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={decisionSaving}
                      onClick={() => handleDecision('ACCEPTEE')}
                      className="min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Accepter</span>
                    </button>
                    <button
                      type="button"
                      disabled={decisionSaving}
                      onClick={() => handleDecision('REFUSEE')}
                      className="min-h-[46px] flex items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm font-semibold text-red-600 dark:text-red-300 hover:bg-red-500/20 transition-colors"
                    >
                      <XCircle className="h-4 w-4" />
                      <span>Refuser</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResumeAnalysis(currentAnalysis, true)}
                      className="min-h-[46px] flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Calculator className="h-4 w-4" />
                      <span>Simuler</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Historique des analyses OCR cliquable */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-cyan-500" />
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Historique & reprise
                </h2>
              </div>
              <span className="font-mono-nums text-xs text-slate-500 dark:text-slate-400">
                {filteredHistory.length} analyse{filteredHistory.length > 1 ? 's' : ''}
              </span>
            </div>

            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Cliquez sur une analyse pour la reprendre ou l&apos;ouvrir dans le calculateur.
            </p>

            {historyLoading ? (
              <div className="mt-4 space-y-2.5">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredHistory.length === 0 ? (
              <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
                Aucune analyse enregistrée pour ces filtres.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto pr-1">
                {filteredHistory.slice(0, 30).map((item) => {
                  const effKm = getEffectiveEuroKm(item);
                  const effHr = getEffectiveEuroHeure(item);
                  const effApp =
                    item.score_approche_pct_calc != null
                      ? Number(item.score_approche_pct_calc)
                      : null;
                  const kmStyle = TIER_STYLES[getKmTier(effKm, settings)];
                  const hrStyle = TIER_STYLES[getHourlyTier(effHr, settings)];
                  const appStyle = effApp !== null ? TIER_STYLES[getApproachTier(effApp)] : null;
                  const dec = (item.decision_chauffeur || 'EN ATTENTE').toUpperCase();
                  const decColor =
                    dec === 'ACCEPTEE'
                      ? TIER_STYLES.vert.text
                      : dec === 'REFUSEE'
                        ? TIER_STYLES.rouge.text
                        : TIER_STYLES.jaune.text;

                  const isSelected = currentAnalysis?.id === item.id;

                  return (
                    <li key={item.id} className="py-2.5">
                      <div
                        className={`flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 transition-colors ${
                          isSelected
                            ? 'bg-emerald-500/10 border border-emerald-500/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleResumeAnalysis(item, false)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                            <span className="truncate">{item.plateforme || 'Offre'}</span>
                            <span className="font-mono-nums">{formatEuro(item.prix_annonce)}</span>
                            <span className={`text-[11px] font-semibold ${decColor}`}>{dec}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {formatNumber(item.distance_totale_km, 1)} km ·{' '}
                            {formatNumber(item.temps_total_min, 0)} min ·{' '}
                            {formatDateTimeFr(item.created_at)}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-3 font-mono-nums text-xs font-semibold">
                            <span className={kmStyle.text}>{formatNumber(effKm, 2)} €/km</span>
                            <span className={hrStyle.text}>{formatNumber(effHr, 1)} €/h</span>
                            {appStyle && effApp !== null && (
                              <span className={appStyle.text}>
                                App. {formatNumber(effApp, 0)}%
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isPendingDecision(item.decision_chauffeur) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!ocrUnlocked) {
                                  openPaywall('ocr_bulle');
                                  return;
                                }
                                showOfferInBubble(item);
                              }}
                              title="Ouvrir dans la bulle flottante"
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-xs font-semibold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/20"
                            >
                              {ocrUnlocked ? (
                                <Radar className="h-3.5 w-3.5" />
                              ) : (
                                <Lock className="h-3.5 w-3.5 text-amber-500" />
                              )}
                              <span className="hidden sm:inline">Bulle</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleResumeAnalysis(item, true)}
                            title="Reprendre dans le calculateur"
                            aria-label="Reprendre dans le calculateur"
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Reprendre</span>
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveManualCourse}
            className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 space-y-4"
          >
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Simulateur & saisie rapide
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {['Uber', 'Bolt', 'Heetch', 'Autre', 'Privée'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPlatform(p);
                    if (p !== 'Autre') setCustomPlatform('');
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                    platform === p
                      ? 'bg-emerald-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            {platform === 'Autre' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Nom de la plateforme
                </label>
                <input
                  type="text"
                  required
                  value={customPlatform}
                  onChange={(e) => setCustomPlatform(e.target.value)}
                  placeholder="Ex: Allocab, Marcel, G7..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Prix (€)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={prix}
                  onChange={(e) => setPrix(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Distance (km)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  required
                  value={distanceKm}
                  onChange={(e) => setDistanceKm(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Durée (min)
                </label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={dureeMin}
                  onChange={(e) => setDureeMin(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={depart}
                onChange={(e) => setDepart(e.target.value)}
                placeholder="Départ (optionnel)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={arrivee}
                onChange={(e) => setArrivee(e.target.value)}
                placeholder="Arrivée (optionnel)"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <button
              type="submit"
              disabled={savingManual}
              className="w-full min-h-[48px] rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
            >
              {savingManual ? 'Enregistrement...' : 'Enregistrer cette course'}
            </button>
          </form>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Verdict de rentabilité
              </h2>
              {renderVerdictBadge(manualEco.euroKmBrut)}
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <div
                className={`rounded-xl border p-4 ${
                  TIER_STYLES[getMarginTier(manualEco.margeNette, Number(prix) || 0)].border
                } ${TIER_STYLES[getMarginTier(manualEco.margeNette, Number(prix) || 0)].softBg}`}
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">Marge nette réelle</p>
                <p
                  className={`mt-1 font-mono-nums text-2xl font-bold ${
                    TIER_STYLES[getMarginTier(manualEco.margeNette, Number(prix) || 0)].text
                  }`}
                >
                  {formatEuro(manualEco.margeNette)}
                </p>
              </div>
              <div
                className={`rounded-xl border p-4 ${
                  TIER_STYLES[getKmTier(manualEco.euroKmBrut, settings)].border
                } ${TIER_STYLES[getKmTier(manualEco.euroKmBrut, settings)].softBg}`}
              >
                <p className="text-xs text-slate-500 dark:text-slate-400">Rentabilité (€/km)</p>
                <p
                  className={`mt-1 font-mono-nums text-2xl font-bold ${
                    TIER_STYLES[getKmTier(manualEco.euroKmBrut, settings)].text
                  }`}
                >
                  {formatNumber(manualEco.euroKmBrut, 2)} €/km
                </p>
                <p className="mt-0.5 font-mono-nums text-xs text-slate-500 dark:text-slate-400">
                  Net : {formatNumber(manualEco.euroKmNet, 2)} €/km
                </p>
              </div>
            </div>

            <dl className="mt-5 space-y-2.5 text-sm">
              <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 dark:text-slate-400">
                  Commission ({manualEco.commissionPct}%)
                </dt>
                <dd className="font-mono-nums text-slate-900 dark:text-white">
                  -{formatEuro(manualEco.commissionAmount)}
                </dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 dark:text-slate-400">Carburant estimé</dt>
                <dd className="font-mono-nums text-slate-900 dark:text-white">
                  -{formatEuro(manualEco.coutCarburant)}
                </dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-slate-500 dark:text-slate-400">Taux horaire brut / net</dt>
                <dd
                  className={`font-mono-nums font-semibold ${
                    TIER_STYLES[getHourlyTier(manualEco.euroHeureBrut, settings)].text
                  }`}
                >
                  {formatEuro(manualEco.euroHeureBrut, 0)}/h · {formatEuro(manualEco.euroHeureNet, 0)}/h
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}
      </div>
    </div>
  );
};
