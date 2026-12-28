import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Car,
  ChevronRight,
  Clock,
  Fuel,
  Lock,
  MapPin,
  Navigation,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Square,
  Star,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import { MonthlyGoalProjection } from '../components/MonthlyGoalProjection';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { VehicleMaintenanceCard } from '../components/VehicleMaintenanceCard';
import { VtcSiteLivePromo } from '../components/VtcSiteLivePromo';
import type { GpsSubTab } from './GpsPage';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT, useAutoOcrBubble } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatDateTimeFr, formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import { getPrivateDurationMap, resolvePrivateRideDuration } from '../lib/privateRideDuration';
import { supabase } from '../lib/supabase';
import {
  computeRideAverageNote,
  getApproachTier,
  getGoalTier,
  getHourlyTier,
  getKmTier,
  getMarginTier,
  TIER_STYLES,
} from '../lib/thresholds';
import {
  AppTab,
  CourseAnalyse,
  CoursePlateforme,
  CoursePrivee,
  ServiceStatus,
  TempsTravailRecord,
} from '../types/vtc';

interface HomePageProps {
  onNavigate: (tab: AppTab, gpsSubTab?: GpsSubTab) => void;
}

interface RecentRideDetail {
  id: string;
  source: 'plateforme' | 'privee';
  label: string;
  subtitle: string;
  montant: number;
  km: number;
  durationMin: number;
  date: string;
  adresseDepart?: string | null;
  adresseArrivee?: string | null;
  villeArrivee?: string | null;
  cpArrivee?: string | null;
  prixCarburant?: number | null;
  consommation?: number | null;
  tauxApprochePct?: number | null;
  euroHeurePrevisionnel?: number | null;
  niveauCourse?: string | null;
}

interface SessionWindow {
  startMs: number;
  endMs: number | null;
  pausedMs: number;
  pauseStartedAtMs: number | null;
}

const SESSION_WINDOW_KEY_PREFIX = 'vtc_pilot_session_window_v1_';

function getSessionStorageKey(userId: string): string {
  return `${SESSION_WINDOW_KEY_PREFIX}${userId}`;
}

function readStoredSessionWindow(userId?: string | null): SessionWindow | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(getSessionStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionWindow>;
    if (typeof parsed.startMs !== 'number' || !Number.isFinite(parsed.startMs)) {
      return null;
    }
    return {
      startMs: parsed.startMs,
      endMs: typeof parsed.endMs === 'number' && Number.isFinite(parsed.endMs) ? parsed.endMs : null,
      pausedMs: typeof parsed.pausedMs === 'number' && Number.isFinite(parsed.pausedMs) ? parsed.pausedMs : 0,
      pauseStartedAtMs:
        typeof parsed.pauseStartedAtMs === 'number' && Number.isFinite(parsed.pauseStartedAtMs)
          ? parsed.pauseStartedAtMs
          : null,
    };
  } catch {
    return null;
  }
}

function writeStoredSessionWindow(userId: string, win: SessionWindow | null) {
  try {
    if (!win) {
      localStorage.removeItem(getSessionStorageKey(userId));
    } else {
      localStorage.setItem(getSessionStorageKey(userId), JSON.stringify(win));
    }
  } catch {
    // Ignore storage errors
  }
}

function reconstructSessionWindowFromHistory(records: TempsTravailRecord[]): SessionWindow | null {
  if (records.length === 0) return null;
  const chrono = [...records].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  let current: SessionWindow | null = null;
  for (const rec of chrono) {
    const ts = new Date(rec.created_at).getTime();
    if (!Number.isFinite(ts)) continue;

    if (rec.status === 'En service') {
      if (!current || current.endMs !== null) {
        current = {
          startMs: ts,
          endMs: null,
          pausedMs: 0,
          pauseStartedAtMs: null,
        };
      } else if (current.pauseStartedAtMs !== null) {
        const prevPauseStart: number = current.pauseStartedAtMs;
        current = {
          startMs: current.startMs,
          endMs: current.endMs,
          pausedMs: current.pausedMs + Math.max(0, ts - prevPauseStart),
          pauseStartedAtMs: null,
        };
      }
    } else if (rec.status === 'En pause') {
      if (current && current.endMs === null && current.pauseStartedAtMs === null) {
        current = {
          startMs: current.startMs,
          endMs: current.endMs,
          pausedMs: current.pausedMs,
          pauseStartedAtMs: ts,
        };
      }
    } else if (rec.status === 'Fin de service') {
      if (current && current.endMs === null) {
        const extraPause: number =
          current.pauseStartedAtMs !== null ? Math.max(0, ts - current.pauseStartedAtMs) : 0;
        current = {
          startMs: current.startMs,
          endMs: ts,
          pausedMs: current.pausedMs + extraPause,
          pauseStartedAtMs: null,
        };
      }
    }
  }

  return current;
}

function getEffectiveRideTimestampMs(dateCourse: string, createdAt?: string | null): number {
  const dCourse = dateCourse ? new Date(dateCourse) : null;
  const dCreated = createdAt ? new Date(createdAt) : null;
  const courseValid = dCourse && !Number.isNaN(dCourse.getTime());
  const createdValid = dCreated && !Number.isNaN(dCreated.getTime());

  if (courseValid && createdValid) {
    // Manual entries from CoursesPage store 12:00:00 local placeholder on date_course;
    // when added on the same local day, use created_at so they match the live shift window accurately.
    const sameDay =
      dCourse.getFullYear() === dCreated.getFullYear() &&
      dCourse.getMonth() === dCreated.getMonth() &&
      dCourse.getDate() === dCreated.getDate();
    const isNoonPlaceholder =
      dCourse.getHours() === 12 && dCourse.getMinutes() === 0 && dCourse.getSeconds() === 0;
    if (sameDay && isNoonPlaceholder) {
      return dCreated.getTime();
    }
  }

  if (courseValid) return dCourse.getTime();
  if (createdValid) return dCreated.getTime();
  return 0;
}

function computeElapsedMinutes(win: SessionWindow | null, nowMs: number): number {
  if (!win) return 0;
  const effectiveEnd =
    win.endMs !== null
      ? win.endMs
      : win.pauseStartedAtMs !== null
        ? win.pauseStartedAtMs
        : nowMs;
  const activeMs = Math.max(0, effectiveEnd - win.startMs - win.pausedMs);
  return Math.floor(activeMs / 60000);
}

export const HomePage: React.FC<HomePageProps> = ({ onNavigate }) => {
  const { user, profile } = useAuth();
  const { settings, updateSettings, computeCourseEconomics } = useDriverSettings();
  const { isFeatureUnlocked, openPaywall } = useEntitlements();
  const {
    isNativeBubbleSupported,
    isScreenScanning,
    isScreenScanSupported,
    startScreenScan,
    stopScreenScan,
    openQuickFileScan,
    pendingOffers,
    setBubbleMinimized,
  } = useAutoOcrBubble();

  const [serviceStatus, setServiceStatus] = useState<ServiceStatus>('Fin de service');
  const [statusLoading, setStatusLoading] = useState(false);
  const [sessionWindow, setSessionWindow] = useState<SessionWindow | null>(() =>
    readStoredSessionWindow(user?.id)
  );
  const [elapsedMinutes, setElapsedMinutes] = useState(() =>
    computeElapsedMinutes(readStoredSessionWindow(user?.id), Date.now())
  );

  const [loading, setLoading] = useState(true);
  const [platCourses, setPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [recentRides, setRecentRides] = useState<RecentRideDetail[]>([]);
  const [selectedRide, setSelectedRide] = useState<RecentRideDetail | null>(null);

  useEffect(() => {
    setSessionWindow(readStoredSessionWindow(user?.id));
  }, [user?.id]);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const today = todayIsoDate();
    const todayStartIso = `${today}T00:00:00`;

    try {
      const statusRes = await supabase
        .from('TempsdeTravailJournalier')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(30);

      const historyRecords = (statusRes.data || []) as TempsTravailRecord[];
      let activeWindow = readStoredSessionWindow(user.id);

      if (historyRecords.length > 0) {
        const latest = historyRecords[0];
        setServiceStatus(latest.status);

        const rebuilt = reconstructSessionWindowFromHistory(historyRecords);
        const isStoredEnded = activeWindow ? activeWindow.endMs !== null : true;
        const isLatestEnded = latest.status === 'Fin de service';
        const isRemoteNewer =
          rebuilt !== null &&
          (!activeWindow ||
            isStoredEnded !== isLatestEnded ||
            rebuilt.startMs > activeWindow.startMs + 5000);

        if (isRemoteNewer && rebuilt) {
          activeWindow = rebuilt;
          writeStoredSessionWindow(user.id, rebuilt);
        }
      }

      setSessionWindow(activeWindow);

      const todayStartMs = new Date(todayStartIso).getTime();
      const queryStartMs = activeWindow
        ? Math.min(todayStartMs, activeWindow.startMs)
        : todayStartMs;
      const queryStartIso = new Date(queryStartMs).toISOString();

      const [coursesRes, privesRes] = await Promise.all([
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', queryStartIso)
          .order('date_course', { ascending: false })
          .limit(200),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', queryStartIso)
          .order('date_course', { ascending: false })
          .limit(200),
      ]);

      const fetchedPlat = (coursesRes.data || []) as CoursePlateforme[];
      const fetchedPriv = (privesRes.data || []) as CoursePrivee[];
      setPlatCourses(fetchedPlat);
      setPrivCourses(fetchedPriv);

      const todayPlat = fetchedPlat.filter(
        (c) => getEffectiveRideTimestampMs(c.date_course, c.created_at) >= todayStartMs
      );
      const todayPriv = fetchedPriv.filter(
        (c) => getEffectiveRideTimestampMs(c.date_course, c.created_at) >= todayStartMs
      );

      const analyseIds = todayPlat
        .map((c) => c.course_analyse_id)
        .filter((id): id is string => Boolean(id));

      const analysesById = new Map<string, Partial<CourseAnalyse>>();
      if (analyseIds.length > 0) {
        const { data: analyseData } = await supabase
          .from('course_analyse')
          .select(
            'id, score_approche_pct_calc, euro_heure_previsionnel, temps_total_min, niveau_course, ville_arrivee, cp_arrivee, adresse_depart, adresse_arrivee'
          )
          .eq('user_id', user.id)
          .in('id', analyseIds);

        ((analyseData || []) as Array<Partial<CourseAnalyse>>).forEach((a) => {
          if (a.id) analysesById.set(a.id, a);
        });
      }

      const combined: RecentRideDetail[] = [
        ...todayPlat.map((c) => {
          const linked = c.course_analyse_id ? analysesById.get(c.course_analyse_id) : undefined;
          const depart = c.adresse_depart || linked?.adresse_depart || null;
          const arrivee = c.adresse_arrivee || linked?.adresse_arrivee || null;
          return {
            id: c.id,
            source: 'plateforme' as const,
            label: c.plateforme || 'Course plateforme',
            subtitle:
              depart && arrivee ? `${depart} → ${arrivee}` : 'Trajet enregistré',
            montant: Number(c.ca_brut || 0),
            km: Number(c.kilometres || 0),
            durationMin: Number(c.heures || linked?.temps_total_min || 0),
            date: c.date_course,
            adresseDepart: depart,
            adresseArrivee: arrivee,
            villeArrivee: linked?.ville_arrivee ?? null,
            cpArrivee: linked?.cp_arrivee ?? null,
            prixCarburant: c.prix_carburant ?? null,
            consommation: c.consommation ?? null,
            tauxApprochePct:
              linked?.score_approche_pct_calc != null
                ? Number(linked.score_approche_pct_calc)
                : null,
            euroHeurePrevisionnel:
              linked?.euro_heure_previsionnel != null
                ? Number(linked.euro_heure_previsionnel)
                : null,
            niveauCourse: linked?.niveau_course ?? null,
          };
        }),
        ...(() => {
          const storedPrivDurations = getPrivateDurationMap(user.id);
          return todayPriv.map((c) => ({
            id: c.id,
            source: 'privee' as const,
            label: c.libelle || 'Course privée',
            subtitle: 'Client privé',
            montant: Number(c.montant_ttc || 0),
            km: Number(c.kilometres || 0),
            durationMin: resolvePrivateRideDuration(c, storedPrivDurations),
            date: c.date_course,
            adresseDepart: null,
            adresseArrivee: null,
            villeArrivee: null,
            cpArrivee: null,
            prixCarburant: c.prix_carburant ?? null,
            consommation: c.consommation ?? null,
            tauxApprochePct: null,
            euroHeurePrevisionnel: null,
            niveauCourse: null,
          }));
        })(),
      ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      setRecentRides(combined.slice(0, 6));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
    const onValidated = () => {
      loadData();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onValidated);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onValidated);
    };
  }, [loadData]);

  useEffect(() => {
    const updateElapsed = () => {
      setElapsedMinutes(computeElapsedMinutes(sessionWindow, Date.now()));
    };
    updateElapsed();

    if (!sessionWindow || sessionWindow.endMs !== null || sessionWindow.pauseStartedAtMs !== null) {
      return;
    }

    const timer = window.setInterval(updateElapsed, 15000);
    return () => window.clearInterval(timer);
  }, [sessionWindow]);

  const handleStatusChange = async (nextStatus: ServiceStatus) => {
    if (!user || statusLoading) return;
    setStatusLoading(true);
    try {
      const { data: insertedRow, error } = await supabase
        .from('TempsdeTravailJournalier')
        .insert({
          user_id: user.id,
          status: nextStatus,
        })
        .select('created_at')
        .maybeSingle();

      if (!error) {
        const eventMs = insertedRow?.created_at
          ? new Date(insertedRow.created_at).getTime()
          : Date.now();
        const ts = Number.isFinite(eventMs) ? eventMs : Date.now();

        setServiceStatus(nextStatus);
        setSessionWindow((prev) => {
          let nextWin: SessionWindow | null = prev;

          if (nextStatus === 'En service') {
            if (!prev || prev.endMs !== null) {
              // Nouvelle session depuis "Fin de service" : remise à zéro de l'objectif & compteurs
              nextWin = {
                startMs: ts,
                endMs: null,
                pausedMs: 0,
                pauseStartedAtMs: null,
              };
            } else if (prev.pauseStartedAtMs !== null) {
              // Reprise après pause sur la même session
              nextWin = {
                ...prev,
                pausedMs: prev.pausedMs + Math.max(0, ts - prev.pauseStartedAtMs),
                pauseStartedAtMs: null,
              };
            }
          } else if (nextStatus === 'En pause') {
            if (prev && prev.endMs === null && prev.pauseStartedAtMs === null) {
              nextWin = {
                ...prev,
                pauseStartedAtMs: ts,
              };
            } else if (!prev) {
              nextWin = {
                startMs: ts,
                endMs: null,
                pausedMs: 0,
                pauseStartedAtMs: ts,
              };
            }
          } else if (nextStatus === 'Fin de service') {
            if (prev && prev.endMs === null) {
              const extraPause =
                prev.pauseStartedAtMs !== null ? Math.max(0, ts - prev.pauseStartedAtMs) : 0;
              nextWin = {
                ...prev,
                endMs: ts,
                pausedMs: prev.pausedMs + extraPause,
                pauseStartedAtMs: null,
              };
            }
          }

          writeStoredSessionWindow(user.id, nextWin);
          return nextWin;
        });
      }
    } finally {
      setStatusLoading(false);
    }
  };

  const formatDuration = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${String(m).padStart(2, '0')}m`;
  };

  // Dynamic session metrics strictly bounded by [sessionWindow.startMs, sessionWindow.endMs ?? Infinity]
  const sessionMetrics = useMemo(() => {
    if (!sessionWindow) {
      return {
        caSession: 0,
        margeNetteSession: 0,
        nbCoursesSession: 0,
        kmSession: 0,
        totalCourseMinutesSession: 0,
        rideEvents: [] as Array<{ ts: number; ca: number }>,
      };
    }

    const startBoundary = sessionWindow.startMs;
    const endBoundary = sessionWindow.endMs ?? Number.POSITIVE_INFINITY;

    let caSession = 0;
    let margeNetteSession = 0;
    let nbCoursesSession = 0;
    let kmSession = 0;
    let totalCourseMinutesSession = 0;
    const rideEvents: Array<{ ts: number; ca: number }> = [];

    for (const c of platCourses) {
      const ts = getEffectiveRideTimestampMs(c.date_course, c.created_at);
      if (ts < startBoundary || ts > endBoundary) continue;
      const caVal = Number(c.ca_brut || 0);
      const eco = computeCourseEconomics({
        prix: caVal,
        distanceKm: Number(c.kilometres || 0),
        dureeMin: Number(c.heures || 0),
        platform: c.plateforme || 'Uber',
        isPrivate: false,
      });
      caSession += caVal;
      margeNetteSession += eco.margeNette;
      kmSession += Number(c.kilometres || 0);
      totalCourseMinutesSession += Number(c.heures || 0);
      nbCoursesSession += 1;
      rideEvents.push({ ts, ca: caVal });
    }

    const storedPrivDurations = getPrivateDurationMap(user?.id);
    for (const c of privCourses) {
      const ts = getEffectiveRideTimestampMs(c.date_course, c.created_at);
      if (ts < startBoundary || ts > endBoundary) continue;
      const caVal = Number(c.montant_ttc || 0);
      const durMin = resolvePrivateRideDuration(c, storedPrivDurations);
      const eco = computeCourseEconomics({
        prix: caVal,
        distanceKm: Number(c.kilometres || 0),
        dureeMin: durMin,
        platform: 'Privée',
        isPrivate: true,
      });
      caSession += caVal;
      margeNetteSession += eco.margeNette;
      kmSession += Number(c.kilometres || 0);
      totalCourseMinutesSession += durMin;
      nbCoursesSession += 1;
      rideEvents.push({ ts, ca: caVal });
    }

    rideEvents.sort((a, b) => a.ts - b.ts);

    return {
      caSession,
      margeNetteSession,
      nbCoursesSession,
      kmSession,
      totalCourseMinutesSession,
      rideEvents,
    };
  }, [sessionWindow, platCourses, privCourses, computeCourseEconomics, user?.id]);

  const {
    caSession,
    margeNetteSession,
    nbCoursesSession,
    kmSession,
    totalCourseMinutesSession,
    rideEvents,
  } = sessionMetrics;

  const objectif = Math.max(0, Number(settings.objectifSession || 0));
  const progressionPct = objectif > 0 ? Math.min(100, (caSession / objectif) * 100) : 0;
  const resteAFaire = Math.max(0, objectif - caSession);
  const surplus = Math.max(0, caSession - objectif);

  const activeMinutesForRate =
    elapsedMinutes > 0 ? elapsedMinutes : totalCourseMinutesSession;
  const tauxHoraire =
    activeMinutesForRate > 0 ? caSession / (activeMinutesForRate / 60) : 0;
  const rentabiliteKm = kmSession > 0 ? caSession / kmSession : 0;

  const goalTier = getGoalTier(progressionPct);
  const hourlyTier = getHourlyTier(tauxHoraire, settings);
  const kmTier = getKmTier(rentabiliteKm, settings);
  const marginTier = getMarginTier(margeNetteSession, caSession);

  const goalStyle = TIER_STYLES[goalTier];
  const hourlyStyle = TIER_STYLES[hourlyTier];
  const kmStyle = TIER_STYLES[kmTier];
  const marginStyle = TIER_STYLES[marginTier];

  const sessionStateLabel = !sessionWindow
    ? 'En attente d’En service'
    : serviceStatus === 'En service'
      ? 'En cours'
      : serviceStatus === 'En pause'
        ? 'En pause'
        : 'Session arrêtée';

  const netSignedAbs = Math.abs(margeNetteSession);
  const netIntegerStr = Math.floor(netSignedAbs).toLocaleString('fr-FR');
  const netCentsStr = Math.round((netSignedAbs - Math.floor(netSignedAbs)) * 100)
    .toString()
    .padStart(2, '0');
  const netSignPrefix = margeNetteSession < 0 ? '-' : '';

  const sessionChart = useMemo(() => {
    const svgW = 360;
    const svgH = 128;
    const padLeft = 10;
    const padRight = 10;
    const padTop = 22;
    const padBottom = 22;
    const plotW = svgW - padLeft - padRight;
    const plotH = svgH - padTop - padBottom;
    const baseY = padTop + plotH;

    const spanHours = Math.max(
      8,
      Math.ceil(Math.max(elapsedMinutes, totalCourseMinutesSession, 1) / 120) * 2
    );
    const spanMinutes = spanHours * 60;

    const effectiveCurrentMin = sessionWindow
      ? Math.min(
          spanMinutes,
          Math.max(
            elapsedMinutes,
            rideEvents.length > 0 ? Math.max(12, totalCourseMinutesSession) : 0
          )
        )
      : 0;

    const startMs = sessionWindow?.startMs ?? 0;
    const rawPoints: Array<{ min: number; ca: number }> = [{ min: 0, ca: 0 }];

    if (sessionWindow && rideEvents.length > 0) {
      let runningCa = 0;
      let prevMin = 0;
      for (const ev of rideEvents) {
        runningCa += ev.ca;
        const rawMin = Math.max(0, (ev.ts - startMs) / 60000);
        const clampedMin = Math.min(
          effectiveCurrentMin,
          Math.max(prevMin, rawMin)
        );
        prevMin = clampedMin;
        rawPoints.push({ min: clampedMin, ca: runningCa });
      }
      if (effectiveCurrentMin > prevMin) {
        rawPoints.push({ min: effectiveCurrentMin, ca: runningCa });
      }
    }

    const pacePerHour =
      effectiveCurrentMin >= 10 && caSession > 0
        ? caSession / (effectiveCurrentMin / 60)
        : 0;
    const rawProjectedCa =
      sessionWindow &&
      serviceStatus !== 'Fin de service' &&
      pacePerHour > 0 &&
      effectiveCurrentMin < spanMinutes
        ? caSession + pacePerHour * ((spanMinutes - effectiveCurrentMin) / 60)
        : null;

    const scaleCeiling = Math.max(objectif, caSession, 40);
    const cappedProjForScale =
      rawProjectedCa !== null ? Math.min(rawProjectedCa, scaleCeiling * 1.45) : 0;
    const yMax = Math.max(scaleCeiling, cappedProjForScale) * 1.15;

    const toX = (min: number) =>
      padLeft + (Math.min(spanMinutes, Math.max(0, min)) / spanMinutes) * plotW;
    const toY = (val: number) =>
      baseY - (Math.min(yMax, Math.max(0, val)) / yMax) * plotH;

    const coords = rawPoints.map((pt) => ({
      x: toX(pt.min),
      y: toY(pt.ca),
    }));

    const linePath = coords
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    const lastPt = coords[coords.length - 1] ?? { x: padLeft, y: baseY };
    const areaPath =
      coords.length > 1
        ? `${linePath} L ${lastPt.x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
        : '';

    const targetEnd = { x: toX(spanMinutes), y: toY(objectif) };
    const targetStart = { x: toX(0), y: toY(0) };

    let projEnd: { x: number; y: number } | null = null;
    if (rawProjectedCa !== null && effectiveCurrentMin < spanMinutes) {
      if (rawProjectedCa <= yMax) {
        projEnd = { x: toX(spanMinutes), y: toY(rawProjectedCa) };
      } else {
        const ratio = (yMax - caSession) / Math.max(1, rawProjectedCa - caSession);
        const exitMin =
          effectiveCurrentMin + ratio * (spanMinutes - effectiveCurrentMin);
        projEnd = { x: toX(exitMin), y: toY(yMax) };
      }
    }

    const tickStepHours = spanHours / 4;
    const xTicks = [0, 1, 2, 3, 4].map((i) => {
      const h = Math.round(i * tickStepHours);
      return {
        label: `${h}h`,
        x: toX((i * spanMinutes) / 4),
      };
    });

    const dotLabelAnchor: 'start' | 'end' =
      lastPt.x > svgW * 0.68 ? 'end' : 'start';
    const dotLabelX = dotLabelAnchor === 'end' ? lastPt.x - 8 : lastPt.x + 8;
    const dotLabelY = Math.min(baseY - 6, Math.max(padTop + 10, lastPt.y + 14));

    return {
      svgW,
      svgH,
      padLeft,
      padRight,
      padTop,
      baseY,
      linePath,
      areaPath,
      lastPt,
      hasMovement: coords.length > 1 && (effectiveCurrentMin > 0 || caSession > 0),
      targetStart,
      targetEnd,
      projEnd,
      xTicks,
      dotLabelAnchor,
      dotLabelX,
      dotLabelY,
    };
  }, [
    sessionWindow,
    elapsedMinutes,
    totalCourseMinutesSession,
    rideEvents,
    caSession,
    serviceStatus,
    objectif,
  ]);

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235106_eb207084.png"
        imageAlt="Cockpit chauffeur VTC-Profit Live"
        title="Cockpit Chauffeur"
        subtitle={
          <span>
            {profile?.email || user?.email} · Abonnement{' '}
            {profile?.statut_abonnement || settings.niveauAbonnement}
          </span>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                if (!isFeatureUnlocked('ocr_bulle')) {
                  openPaywall('ocr_bulle');
                  return;
                }
                if (isScreenScanning) {
                  stopScreenScan();
                } else if (isScreenScanSupported) {
                  void startScreenScan();
                } else {
                  openQuickFileScan();
                }
              }}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold backdrop-blur-md transition-colors whitespace-nowrap ${
                isScreenScanning
                  ? 'border-cyan-400/60 bg-cyan-500/25 text-cyan-200'
                  : 'border-white/20 bg-slate-900/75 text-white hover:bg-slate-900/90'
              }`}
            >
              {isFeatureUnlocked('ocr_bulle') ? (
                <Radar className="h-4 w-4 text-cyan-400" />
              ) : (
                <Lock className="h-3.5 w-3.5 text-amber-400" />
              )}
              <span>
                {isScreenScanning
                  ? isNativeBubbleSupported
                    ? 'Bulle active'
                    : 'Veille écran active'
                  : isScreenScanSupported
                    ? isNativeBubbleSupported
                      ? 'Bulle flottante'
                      : 'Veille écran auto'
                    : 'Scanner une capture'}
              </span>
            </button>

            {pendingOffers.length > 0 && (
              <button
                type="button"
                onClick={() => setBubbleMinimized(false)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-amber-500/25 border border-amber-400/50 backdrop-blur-md px-3 py-2 text-xs font-semibold text-amber-200 whitespace-nowrap"
              >
                <span>{pendingOffers.length} à valider</span>
              </button>
            )}

            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/20 bg-slate-900/75 backdrop-blur-md px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900/90 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </>
        }
      />

      {/* 1. Session de travail */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Clock className="h-4 w-4 text-cyan-500" />
              <span>Session de travail</span>
              {sessionWindow && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-nums text-slate-700 dark:text-slate-200">
                    {serviceStatus === 'Fin de service'
                      ? `Dernière session : ${formatDuration(elapsedMinutes)}`
                      : formatDuration(elapsedMinutes)}
                  </span>
                </>
              )}
            </div>
            <p className="mt-1.5 font-display text-xl font-semibold text-slate-900 dark:text-white">
              {serviceStatus === 'En service'
                ? 'En service actif'
                : serviceStatus === 'En pause'
                  ? 'En pause'
                  : 'Hors service'}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={statusLoading}
              onClick={() => handleStatusChange('En service')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                serviceStatus === 'En service'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Play className="h-3.5 w-3.5 shrink-0" />
              <span>En service</span>
            </button>

            <button
              type="button"
              disabled={statusLoading}
              onClick={() => handleStatusChange('En pause')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                serviceStatus === 'En pause'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Pause className="h-3.5 w-3.5 shrink-0" />
              <span>Pause</span>
            </button>

            <button
              type="button"
              disabled={statusLoading}
              onClick={() => handleStatusChange('Fin de service')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                serviceStatus === 'Fin de service'
                  ? 'bg-slate-800 dark:bg-slate-700 text-white shadow-sm'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Square className="h-3.5 w-3.5 shrink-0" />
              <span>Fin</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Objectif & Performance de la session unifiés */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0E172A] p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-sm">
              {/* Top Hero Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    NET · SESSION ({sessionStateLabel})
                  </p>
                  <p
                    className={`mt-1.5 font-mono-nums leading-none tracking-tight ${marginStyle.text}`}
                  >
                    <span className="text-3xl sm:text-4xl font-extrabold">
                      {netSignPrefix}
                      {netIntegerStr}
                    </span>
                    <span className="text-xl sm:text-2xl font-bold">
                      ,{netCentsStr}
                    </span>
                    <span className="ml-1.5 text-xl sm:text-2xl font-bold text-slate-500 dark:text-slate-300">
                      €
                    </span>
                  </p>
                  <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    sur{' '}
                    <span className="font-mono-nums font-bold text-amber-600 dark:text-amber-400">
                      {formatEuro(caSession)}
                    </span>{' '}
                    bruts ·{' '}
                    <span className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                      {nbCoursesSession}
                    </span>{' '}
                    course{nbCoursesSession > 1 ? 's' : ''} ·{' '}
                    <span className="font-mono-nums font-semibold text-slate-700 dark:text-slate-300">
                      {formatNumber(kmSession, 1)} km
                    </span>
                  </p>
                </div>

                {/* Right 2x2 Mini Stat Grid */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-right shrink-0">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      €/H
                    </p>
                    <p
                      className={`font-mono-nums text-base sm:text-lg font-extrabold leading-tight ${
                        tauxHoraire > 0
                          ? 'text-cyan-600 dark:text-cyan-400'
                          : hourlyStyle.text
                      }`}
                    >
                      {formatNumber(tauxHoraire, 2)}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      €/KM
                    </p>
                    <p
                      className={`font-mono-nums text-base sm:text-lg font-extrabold leading-tight ${
                        rentabiliteKm > 0
                          ? 'text-violet-600 dark:text-violet-400'
                          : kmStyle.text
                      }`}
                    >
                      {formatNumber(rentabiliteKm, 2)}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      COURSES
                    </p>
                    <p className="font-mono-nums text-base sm:text-lg font-extrabold leading-tight text-slate-900 dark:text-white">
                      {nbCoursesSession}
                    </p>
                  </div>

                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      TEMPS
                    </p>
                    <p className="font-mono-nums text-base sm:text-lg font-extrabold leading-tight text-slate-900 dark:text-white whitespace-nowrap">
                      {formatDuration(elapsedMinutes)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Integrated Session Goal & Progress Bar */}
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800/90 bg-slate-50/70 dark:bg-slate-900/45 px-3.5 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="flex items-center gap-2">
                    <Target className={`h-4 w-4 shrink-0 ${goalStyle.text}`} />
                    <label
                      htmlFor="objectif-session-input"
                      className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      Objectif (€)
                    </label>
                    <input
                      id="objectif-session-input"
                      type="number"
                      min="0"
                      step="5"
                      value={settings.objectifSession}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        updateSettings({ objectifSession: Number.isNaN(val) ? 0 : val });
                      }}
                      className="w-24 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/70 px-2.5 text-right font-mono-nums text-sm font-bold text-slate-900 dark:text-white focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono-nums">
                    <span className="text-slate-500 dark:text-slate-400">
                      {resteAFaire > 0 ? (
                        <>
                          Reste{' '}
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {formatEuro(resteAFaire)}
                          </span>
                        </>
                      ) : (
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          Objectif atteint (+{formatEuro(surplus)})
                        </span>
                      )}
                    </span>
                    <span className={`font-extrabold ${goalStyle.text}`}>
                      {formatNumber(progressionPct, 1)} %
                    </span>
                  </div>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${goalStyle.bg}`}
                    style={{ width: `${Math.min(100, Math.max(0, progressionPct))}%` }}
                  />
                </div>
              </div>

              {/* Trajectory & Goal SVG Graph */}
              <div className="pt-1">
                <svg
                  viewBox={`0 0 ${sessionChart.svgW} ${sessionChart.svgH}`}
                  className="w-full h-32 sm:h-36 overflow-visible select-none"
                  role="img"
                  aria-label="Graphique de performance de la session"
                >
                  <defs>
                    <linearGradient
                      id="sessionPerfAreaGrad"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.32" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
                    </linearGradient>
                    <filter
                      id="sessionDotGlow"
                      x="-60%"
                      y="-60%"
                      width="220%"
                      height="220%"
                    >
                      <feGaussianBlur stdDeviation="2.5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Baseline */}
                  <line
                    x1={sessionChart.padLeft}
                    y1={sessionChart.baseY}
                    x2={sessionChart.svgW - sessionChart.padRight}
                    y2={sessionChart.baseY}
                    stroke="currentColor"
                    className="text-slate-200 dark:text-slate-800"
                    strokeWidth="1"
                  />

                  {/* Objective dashed pace line */}
                  {objectif > 0 && (
                    <>
                      <line
                        x1={sessionChart.targetStart.x}
                        y1={sessionChart.targetStart.y}
                        x2={sessionChart.targetEnd.x}
                        y2={sessionChart.targetEnd.y}
                        stroke="#F59E0B"
                        strokeOpacity="0.7"
                        strokeWidth="1.5"
                        strokeDasharray="4 4"
                      />
                      <text
                        x={sessionChart.targetEnd.x - 2}
                        y={Math.max(12, sessionChart.targetEnd.y - 7)}
                        textAnchor="end"
                        className="fill-amber-600 dark:fill-amber-400 text-[10px] font-mono-nums font-semibold"
                      >
                        objectif {Math.round(objectif).toLocaleString('fr-FR')} €
                      </text>
                    </>
                  )}

                  {/* Emerald area under session curve */}
                  {sessionChart.hasMovement && sessionChart.areaPath && (
                    <path
                      d={sessionChart.areaPath}
                      fill="url(#sessionPerfAreaGrad)"
                    />
                  )}

                  {/* Dashed green projection line */}
                  {sessionChart.projEnd && (
                    <line
                      x1={sessionChart.lastPt.x}
                      y1={sessionChart.lastPt.y}
                      x2={sessionChart.projEnd.x}
                      y2={sessionChart.projEnd.y}
                      stroke="#10B981"
                      strokeOpacity="0.85"
                      strokeWidth="1.75"
                      strokeDasharray="3 3.5"
                    />
                  )}

                  {/* Solid emerald session curve */}
                  {sessionChart.hasMovement && (
                    <path
                      d={sessionChart.linePath}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Glowing current position dot + value */}
                  {sessionWindow && (
                    <>
                      <circle
                        cx={sessionChart.lastPt.x}
                        cy={sessionChart.lastPt.y}
                        r="7"
                        fill="#10B981"
                        fillOpacity="0.22"
                      />
                      <circle
                        cx={sessionChart.lastPt.x}
                        cy={sessionChart.lastPt.y}
                        r="3.8"
                        filter="url(#sessionDotGlow)"
                        className="fill-white dark:fill-[#0E172A] stroke-emerald-500"
                        strokeWidth="2.5"
                      />
                      <text
                        x={sessionChart.dotLabelX}
                        y={sessionChart.dotLabelY}
                        textAnchor={sessionChart.dotLabelAnchor}
                        className="fill-slate-800 dark:fill-slate-100 text-[10px] font-mono-nums font-bold"
                      >
                        {Math.round(caSession).toLocaleString('fr-FR')} €
                      </text>
                    </>
                  )}

                  {/* X-axis ticks */}
                  {sessionChart.xTicks.map((tick) => (
                    <text
                      key={tick.label}
                      x={tick.x}
                      y={sessionChart.svgH - 4}
                      textAnchor="middle"
                      className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono-nums"
                    >
                      {tick.label}
                    </text>
                  ))}
                </svg>
              </div>
      </section>

      {/* Objectif mensuel & projection de fin de mois (Gratuit) */}
      <MonthlyGoalProjection onOpenFinances={() => onNavigate('finances')} />

      {/* Entretien véhicule & rappels kilométriques (Gratuit) */}
      <VehicleMaintenanceCard onOpenPage={() => onNavigate('entretien')} />

      {/* Actions rapides */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('analyse')}
          className="flex items-center justify-between rounded-2xl bg-emerald-600 p-5 text-left text-white shadow-lg shadow-emerald-950/20 hover:bg-emerald-500 transition-colors"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-base font-semibold">Analyser une course</p>
              <p className="text-xs text-emerald-100">Scan OCR ou calcul instantané</p>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 opacity-80" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('courses')}
          className="flex items-center justify-between rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <Plus className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Ajouter une course
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Plateforme ou course privée</p>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('gps', 'gps')}
          className="flex items-center justify-between rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
        >
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Navigation className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-base font-semibold text-slate-900 dark:text-white">
                GPS &amp; Fin de service
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug">
                Stations essence, événements, gares &amp; aéroports
                {settings.villeFinService ? ` · ${settings.villeFinService}` : ''}
              </p>
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
        </button>
      </section>

      {/* Dernières courses et Seuils */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Dernières courses du jour
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('courses')}
              className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
            >
              Tout voir
            </button>
          </div>

          {loading ? (
            <div className="mt-4 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
              ))}
            </div>
          ) : recentRides.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center">
              <Car className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">
                Aucune course enregistrée aujourd&apos;hui
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Scannez une proposition ou ajoutez votre première course.
              </p>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {recentRides.map((ride) => {
                const rideRatio = ride.km > 0 ? ride.montant / ride.km : 0;
                const rideStyle = TIER_STYLES[getKmTier(rideRatio, settings)];
                return (
                  <li key={`${ride.source}-${ride.id}`}>
                    <button
                      type="button"
                      onClick={() => setSelectedRide(ride)}
                      className="w-full flex items-center justify-between gap-4 py-3.5 px-2 -mx-2 rounded-xl text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                          <span className="truncate">{ride.label}</span>
                          <span className="text-xs font-normal text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs font-normal text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatNumber(ride.km, 1)} km
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {ride.subtitle} · {formatDateTimeFr(ride.date)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <span className={`font-mono-nums text-sm font-bold whitespace-nowrap ${rideStyle.text}`}>
                            {formatEuro(ride.montant)}
                          </span>
                          {ride.km > 0 && (
                            <p className={`font-mono-nums text-xs ${rideStyle.text}`}>
                              {formatNumber(rideRatio, 2)} €/km
                            </p>
                          )}
                        </div>
                        <ChevronRight className="h-4 w-4 text-slate-400" />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-emerald-500" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Seuils de rentabilité
            </h2>
          </div>

          <div className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">Seuil Vert (optimal)</span>
              <span className="font-mono-nums font-semibold text-emerald-600 dark:text-emerald-400">
                ≥ {formatNumber(settings.seuilVert, 2)} €/km
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">Seuil Jaune (moyen)</span>
              <span className="font-mono-nums font-semibold text-amber-600 dark:text-amber-400">
                {formatNumber(settings.seuilRouge, 2)} – {formatNumber(settings.seuilVert, 2)} €/km
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-600 dark:text-slate-400">Seuil Rouge (alerte)</span>
              <span className="font-mono-nums font-semibold text-red-600 dark:text-red-400">
                &lt; {formatNumber(settings.seuilRouge, 2)} €/km
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-600 dark:text-slate-400">Objectif horaire</span>
              <span className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                {formatEuro(settings.seuilRentabilite, 0)}/h
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="mt-4 w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Ajuster mes paramètres
          </button>
        </section>
      </div>

      {/* Promo VTC Site Live — Développement clientèle privée */}
      <VtcSiteLivePromo variant="full" />

      {/* Modale détail complet d'une course */}
      {selectedRide && (() => {
        const isPrivate = selectedRide.source === 'privee';
        const eco = computeCourseEconomics({
          prix: selectedRide.montant,
          distanceKm: selectedRide.km,
          dureeMin: selectedRide.durationMin,
          platform: selectedRide.label,
          isPrivate,
        });
        const prixCarbu = selectedRide.prixCarburant ?? settings.prixCarburant;
        const conso = selectedRide.consommation ?? settings.consommation;
        const coutCarburantExact = (selectedRide.km * conso * prixCarbu) / 100;
        const margeNetteExacte = eco.caNetPlateforme - coutCarburantExact;

        const ratioKm = selectedRide.km > 0 ? selectedRide.montant / selectedRide.km : 0;
        const rideKmStyle = TIER_STYLES[getKmTier(ratioKm, settings)];
        const rideMarginStyle = TIER_STYLES[getMarginTier(margeNetteExacte, selectedRide.montant)];
        const rideHourly =
          selectedRide.euroHeurePrevisionnel ??
          (selectedRide.durationMin > 0 ? eco.euroHeureBrut : null);
        const rideHourlyStyle =
          rideHourly !== null ? TIER_STYLES[getHourlyTier(rideHourly, settings)] : null;
        const rideApproachStyle =
          selectedRide.tauxApprochePct != null
            ? TIER_STYLES[getApproachTier(selectedRide.tauxApprochePct)]
            : null;
        const rideNote = computeRideAverageNote({
          approachPct: selectedRide.tauxApprochePct,
          hourlyRate: rideHourly,
          kmRate: selectedRide.km > 0 ? ratioKm : null,
          settings,
        });
        const rideNoteStyle = TIER_STYLES[rideNote.tier];

        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setSelectedRide(null)}
          >
            <div
              className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-5"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {selectedRide.label}
                    </h2>
                    <span
                      className={`rounded-lg border px-2 py-0.5 text-xs font-semibold ${rideKmStyle.softBg} ${rideKmStyle.border} ${rideKmStyle.text}`}
                    >
                      {rideKmStyle.label}
                    </span>
                    {rideNote.note !== null && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono-nums text-xs font-bold ${rideNoteStyle.softBg} ${rideNoteStyle.border} ${rideNoteStyle.text}`}
                      >
                        <Star className="h-3 w-3 fill-current" />
                        {formatNumber(rideNote.note, 1)}/10
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {isPrivate ? 'Course privée' : 'Course plateforme'} · {formatDateTimeFr(selectedRide.date)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedRide(null)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Fermer les détails"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Itinéraire */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5 text-sm">
                <div className="flex items-start gap-2.5">
                  <MapPin className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">Départ</p>
                    <p className="font-medium text-slate-900 dark:text-white break-words">
                      {selectedRide.adresseDepart || 'Non renseigné'}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 border-t border-slate-200/70 dark:border-slate-800 pt-2.5">
                  <Navigation className="h-4 w-4 text-cyan-500 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">Arrivée</p>
                    <p className="font-medium text-slate-900 dark:text-white break-words">
                      {selectedRide.adresseArrivee ||
                        (selectedRide.villeArrivee
                          ? `${selectedRide.villeArrivee}${selectedRide.cpArrivee ? ` (${selectedRide.cpArrivee})` : ''}`
                          : selectedRide.subtitle)}
                    </p>
                  </div>
                </div>
              </div>

              {/* KPIs rentabilité */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">Distance</p>
                  <p className="mt-1 font-mono-nums text-base font-bold text-slate-900 dark:text-white">
                    {formatNumber(selectedRide.km, 2)} km
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">Durée</p>
                  <p className="mt-1 font-mono-nums text-base font-bold text-slate-900 dark:text-white">
                    {selectedRide.durationMin > 0 ? `${formatNumber(selectedRide.durationMin, 0)} min` : '—'}
                  </p>
                </div>

                <div className={`rounded-xl border ${rideKmStyle.border} ${rideKmStyle.softBg} p-3`}>
                  <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Rentabilité
                  </p>
                  <p className={`mt-1 font-mono-nums text-base font-bold ${rideKmStyle.text}`}>
                    {selectedRide.km > 0 ? `${formatNumber(ratioKm, 2)} €/km` : '—'}
                  </p>
                </div>

                <div
                  className={`rounded-xl border ${
                    rideHourlyStyle ? `${rideHourlyStyle.border} ${rideHourlyStyle.softBg}` : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
                  } p-3`}
                >
                  <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Taux horaire
                  </p>
                  <p
                    className={`mt-1 font-mono-nums text-base font-bold ${
                      rideHourlyStyle ? rideHourlyStyle.text : 'text-slate-400'
                    }`}
                  >
                    {rideHourly !== null ? `${formatNumber(rideHourly, 2)} €/h` : '—'}
                  </p>
                </div>

                <div
                  className={`rounded-xl border ${
                    rideApproachStyle ? `${rideApproachStyle.border} ${rideApproachStyle.softBg}` : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
                  } p-3`}
                >
                  <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Approche
                  </p>
                  <p
                    className={`mt-1 font-mono-nums text-base font-bold ${
                      rideApproachStyle ? rideApproachStyle.text : 'text-slate-400'
                    }`}
                  >
                    {selectedRide.tauxApprochePct != null
                      ? `${formatNumber(selectedRide.tauxApprochePct, 1)} %`
                      : '—'}
                  </p>
                </div>

                <div className={`rounded-xl border ${rideMarginStyle.border} ${rideMarginStyle.softBg} p-3`}>
                  <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Marge nette
                  </p>
                  <p className={`mt-1 font-mono-nums text-base font-bold ${rideMarginStyle.text}`}>
                    {formatEuro(margeNetteExacte)}
                  </p>
                </div>
              </div>

              {/* Décomposition financière */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-sm">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Détail financier estimé
                </h3>

                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-300">
                    {isPrivate ? 'Montant TTC' : 'CA Brut annoncé'}
                  </span>
                  <span className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(selectedRide.montant)}
                  </span>
                </div>

                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-300">
                    Commission ({formatNumber(eco.commissionPct, 0)}%)
                  </span>
                  <span className="font-mono-nums font-semibold text-red-500 dark:text-red-400">
                    − {formatEuro(eco.commissionAmount)}
                  </span>
                </div>

                <div className="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <Fuel className="h-3.5 w-3.5 text-amber-500" />
                    Carburant ({formatNumber(conso, 1)} L/100 · {formatNumber(prixCarbu, 2)} €)
                  </span>
                  <span className="font-mono-nums font-semibold text-slate-700 dark:text-slate-200">
                    − {formatEuro(coutCarburantExact)}
                  </span>
                </div>

                <div className="flex justify-between pt-1.5">
                  <span className="font-bold text-slate-900 dark:text-white">Marge nette réelle</span>
                  <span className={`font-mono-nums text-lg font-bold ${rideMarginStyle.text}`}>
                    {formatEuro(margeNetteExacte)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedRide(null)}
                className="w-full min-h-[46px] rounded-xl bg-slate-900 dark:bg-slate-800 text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
