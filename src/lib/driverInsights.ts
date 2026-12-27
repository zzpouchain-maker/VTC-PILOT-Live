import { resolvePrivateRideDuration } from './privateRideDuration';
import { CourseAnalyse, CoursePlateforme, CoursePrivee } from '../types/vtc';

export type InsightsPeriod = '30j' | '90j' | 'tout';

export interface BucketInsight {
  key: string;
  label: string;
  sublabel?: string;
  count: number;
  timedCount: number;
  totalCa: number;
  totalKm: number;
  totalMin: number;
  avgEuroKm: number;
  avgEuroHeure: number | null;
  score: number;
}

export interface DriverProfitInsightsResult {
  totalRides: number;
  timedRides: number;
  zonedRides: number;
  timeSlots: BucketInsight[];
  bestTimeSlot: BucketInsight | null;
  weekdays: BucketInsight[];
  bestWeekday: BucketInsight | null;
  zones: BucketInsight[];
  bestZone: BucketInsight | null;
}

const TIME_SLOTS: Array<{ key: string; label: string; sublabel: string; startHour: number; endHour: number }> = [
  { key: '00-04', label: '00h – 04h', sublabel: 'Nuit & sorties', startHour: 0, endHour: 4 },
  { key: '04-08', label: '04h – 08h', sublabel: 'Matinale & aéroports', startHour: 4, endHour: 8 },
  { key: '08-12', label: '08h – 12h', sublabel: 'Matinée active', startHour: 8, endHour: 12 },
  { key: '12-16', label: '12h – 16h', sublabel: 'Après-midi', startHour: 12, endHour: 16 },
  { key: '16-20', label: '16h – 20h', sublabel: 'Pointe du soir', startHour: 16, endHour: 20 },
  { key: '20-24', label: '20h – 00h', sublabel: 'Soirée', startHour: 20, endHour: 24 },
];

const WEEKDAYS_FR = [
  { key: '1', jsDay: 1, label: 'Lundi', short: 'Lun' },
  { key: '2', jsDay: 2, label: 'Mardi', short: 'Mar' },
  { key: '3', jsDay: 3, label: 'Mercredi', short: 'Mer' },
  { key: '4', jsDay: 4, label: 'Jeudi', short: 'Jeu' },
  { key: '5', jsDay: 5, label: 'Vendredi', short: 'Ven' },
  { key: '6', jsDay: 6, label: 'Samedi', short: 'Sam' },
  { key: '0', jsDay: 0, label: 'Dimanche', short: 'Dim' },
];

function parseRideDateInfo(
  dateCourse?: string | null,
  createdAt?: string | null
): { dateForDay: Date | null; dateWithRealHour: Date | null } {
  const dCourse = dateCourse ? new Date(dateCourse) : null;
  const dCreated = createdAt ? new Date(createdAt) : null;
  const courseValid = dCourse && !Number.isNaN(dCourse.getTime()) ? dCourse : null;
  const createdValid = dCreated && !Number.isNaN(dCreated.getTime()) ? dCreated : null;

  if (!courseValid && !createdValid) {
    return { dateForDay: null, dateWithRealHour: null };
  }

  const primary = courseValid || createdValid!;
  // CoursesPage stores manual entries with local 12:00:00 placeholder on date_course.
  const isNoonPlaceholder =
    courseValid !== null &&
    courseValid.getHours() === 12 &&
    courseValid.getMinutes() === 0 &&
    courseValid.getSeconds() === 0;

  if (isNoonPlaceholder && createdValid) {
    const sameDay =
      courseValid.getFullYear() === createdValid.getFullYear() &&
      courseValid.getMonth() === createdValid.getMonth() &&
      courseValid.getDate() === createdValid.getDate();

    if (sameDay) {
      return { dateForDay: courseValid, dateWithRealHour: createdValid };
    }
    // Backdated manual entry: keep weekday/day from date_course, omit unreliable hour slot
    return { dateForDay: courseValid, dateWithRealHour: null };
  }

  return { dateForDay: primary, dateWithRealHour: primary };
}

function cleanCityLabel(raw: string): string {
  return raw
    .replace(/,\s*France$/i, '')
    .replace(/\bFrance$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractArrivalZone(params: {
  villeArrivee?: string | null;
  cpArrivee?: string | null;
  adresseArrivee?: string | null;
  privateLabel?: string | null;
}): { key: string; label: string; sublabel?: string } | null {
  const villeRaw = cleanCityLabel(params.villeArrivee || '');
  const cpRaw = (params.cpArrivee || '').trim();

  if (villeRaw && !/^\d+$/.test(villeRaw)) {
    const normKey = `${villeRaw.toLowerCase()}|${cpRaw.slice(0, 2)}`;
    return {
      key: normKey,
      label: villeRaw,
      sublabel: cpRaw ? `CP ${cpRaw}` : undefined,
    };
  }

  const addr = (params.adresseArrivee || '').trim();
  if (addr) {
    const cpMatch = addr.match(/([0-9]{5})\s+([^,]+)/);
    if (cpMatch) {
      const cp = cpMatch[1];
      const city = cleanCityLabel(cpMatch[2]);
      if (city && !/^\d+$/.test(city)) {
        return {
          key: `${city.toLowerCase()}|${cp.slice(0, 2)}`,
          label: city,
          sublabel: `CP ${cp}`,
        };
      }
    }

    const parts = addr
      .split(',')
      .map((s) => cleanCityLabel(s))
      .filter(
        (s) =>
          s.length >= 2 &&
          !/^(france|fr)$/i.test(s) &&
          !/^\d+$/.test(s)
      );

    if (parts.length > 0) {
      const candidate = parts[parts.length - 1];
      if (!/^(rue|av\.?|avenue|bd|boulevard|impasse|place|all[ée]e|route|chemin)\b/i.test(candidate)) {
        return {
          key: candidate.toLowerCase(),
          label: candidate,
        };
      }
    }
  }

  // Optional extraction from private ride label like "Paris -> Roissy CDG"
  const priv = (params.privateLabel || '').trim();
  if (priv) {
    const arrowParts = priv.split(/->|→|=>/);
    if (arrowParts.length >= 2) {
      const dest = cleanCityLabel(arrowParts[arrowParts.length - 1]);
      if (dest.length >= 2) {
        return {
          key: dest.toLowerCase(),
          label: dest,
          sublabel: 'Client privé',
        };
      }
    }
  }

  return null;
}

interface MutableAgg {
  key: string;
  label: string;
  sublabel?: string;
  count: number;
  timedCount: number;
  totalCa: number;
  totalKm: number;
  totalMin: number;
  timedCa: number;
}

function finalizeAgg(agg: MutableAgg): BucketInsight {
  const avgEuroKm = agg.totalKm > 0 ? agg.totalCa / agg.totalKm : 0;
  const avgEuroHeure =
    agg.totalMin > 0 && agg.timedCa > 0 ? agg.timedCa / (agg.totalMin / 60) : null;
  const score = avgEuroHeure !== null ? avgEuroHeure : avgEuroKm * 20;
  return {
    key: agg.key,
    label: agg.label,
    sublabel: agg.sublabel,
    count: agg.count,
    timedCount: agg.timedCount,
    totalCa: agg.totalCa,
    totalKm: agg.totalKm,
    totalMin: agg.totalMin,
    avgEuroKm,
    avgEuroHeure,
    score,
  };
}

function pickBestBucket(items: BucketInsight[]): BucketInsight | null {
  const valid = items.filter((b) => b.count > 0 && (b.avgEuroHeure !== null || b.avgEuroKm > 0));
  if (valid.length === 0) return null;
  return [...valid].sort((a, b) => {
    // Prefer buckets with at least 2 rides when comparing single outlier vs proven slot/zone
    const aReliable = a.count >= 2 ? 1 : 0;
    const bReliable = b.count >= 2 ? 1 : 0;
    if (aReliable !== bReliable && valid.some((v) => v.count >= 2)) {
      return bReliable - aReliable;
    }
    return b.score - a.score;
  })[0];
}

export function computeDriverProfitInsights(params: {
  platCourses: CoursePlateforme[];
  privCourses: CoursePrivee[];
  analyses: CourseAnalyse[];
  storedPrivDurations: Record<string, number>;
  period: InsightsPeriod;
  nowMs?: number;
}): DriverProfitInsightsResult {
  const { platCourses, privCourses, analyses, storedPrivDurations, period } = params;
  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs =
    period === '30j'
      ? nowMs - 30 * 86400 * 1000
      : period === '90j'
        ? nowMs - 90 * 86400 * 1000
        : 0;

  const analysesById = new Map<string, CourseAnalyse>();
  analyses.forEach((a) => {
    if (a.id) analysesById.set(a.id, a);
  });

  const slotMap = new Map<string, MutableAgg>();
  TIME_SLOTS.forEach((s) =>
    slotMap.set(s.key, {
      key: s.key,
      label: s.label,
      sublabel: s.sublabel,
      count: 0,
      timedCount: 0,
      totalCa: 0,
      totalKm: 0,
      totalMin: 0,
      timedCa: 0,
    })
  );

  const dayMap = new Map<string, MutableAgg>();
  WEEKDAYS_FR.forEach((d) =>
    dayMap.set(d.key, {
      key: d.key,
      label: d.label,
      sublabel: d.short,
      count: 0,
      timedCount: 0,
      totalCa: 0,
      totalKm: 0,
      totalMin: 0,
      timedCa: 0,
    })
  );

  const zoneMap = new Map<string, MutableAgg>();

  let totalRides = 0;
  let timedRides = 0;
  let zonedRides = 0;

  const pushRide = (ride: {
    ca: number;
    km: number;
    durationMin: number;
    dateCourse?: string | null;
    createdAt?: string | null;
    zone: { key: string; label: string; sublabel?: string } | null;
  }) => {
    if (ride.ca <= 0 && ride.km <= 0) return;

    const { dateForDay, dateWithRealHour } = parseRideDateInfo(ride.dateCourse, ride.createdAt);
    const ts = (dateWithRealHour || dateForDay)?.getTime() || 0;
    if (cutoffMs > 0 && ts > 0 && ts < cutoffMs) return;

    totalRides += 1;
    const validDur = ride.durationMin > 0 ? ride.durationMin : 0;

    if (dateWithRealHour) {
      timedRides += 1;
      const hr = dateWithRealHour.getHours();
      const slotDef = TIME_SLOTS.find((s) => hr >= s.startHour && hr < s.endHour);
      if (slotDef) {
        const agg = slotMap.get(slotDef.key)!;
        agg.count += 1;
        agg.totalCa += ride.ca;
        agg.totalKm += ride.km;
        if (validDur > 0) {
          agg.timedCount += 1;
          agg.totalMin += validDur;
          agg.timedCa += ride.ca;
        }
      }
    }

    if (dateForDay) {
      const jsDayKey = String(dateForDay.getDay());
      const agg = dayMap.get(jsDayKey);
      if (agg) {
        agg.count += 1;
        agg.totalCa += ride.ca;
        agg.totalKm += ride.km;
        if (validDur > 0) {
          agg.timedCount += 1;
          agg.totalMin += validDur;
          agg.timedCa += ride.ca;
        }
      }
    }

    if (ride.zone) {
      zonedRides += 1;
      const existing = zoneMap.get(ride.zone.key);
      if (existing) {
        existing.count += 1;
        existing.totalCa += ride.ca;
        existing.totalKm += ride.km;
        if (validDur > 0) {
          existing.timedCount += 1;
          existing.totalMin += validDur;
          existing.timedCa += ride.ca;
        }
      } else {
        zoneMap.set(ride.zone.key, {
          key: ride.zone.key,
          label: ride.zone.label,
          sublabel: ride.zone.sublabel,
          count: 1,
          timedCount: validDur > 0 ? 1 : 0,
          totalCa: ride.ca,
          totalKm: ride.km,
          totalMin: validDur,
          timedCa: validDur > 0 ? ride.ca : 0,
        });
      }
    }
  };

  platCourses.forEach((c) => {
    const linked = c.course_analyse_id ? analysesById.get(c.course_analyse_id) : undefined;
    const durationMin = Number(c.heures || linked?.temps_total_min || 0);
    const zone = extractArrivalZone({
      villeArrivee: linked?.ville_arrivee,
      cpArrivee: linked?.cp_arrivee,
      adresseArrivee: c.adresse_arrivee || linked?.adresse_arrivee,
    });
    pushRide({
      ca: Number(c.ca_brut || 0),
      km: Number(c.kilometres || 0),
      durationMin,
      dateCourse: c.date_course,
      createdAt: c.created_at || linked?.created_at,
      zone,
    });
  });

  privCourses.forEach((c) => {
    const durationMin = resolvePrivateRideDuration(c, storedPrivDurations);
    const zone = extractArrivalZone({ privateLabel: c.libelle });
    pushRide({
      ca: Number(c.montant_ttc || 0),
      km: Number(c.kilometres || 0),
      durationMin,
      dateCourse: c.date_course,
      createdAt: c.created_at,
      zone,
    });
  });

  const timeSlots = TIME_SLOTS.map((s) => finalizeAgg(slotMap.get(s.key)!));
  const weekdays = WEEKDAYS_FR.map((d) => finalizeAgg(dayMap.get(d.key)!));
  const zones = Array.from(zoneMap.values())
    .map(finalizeAgg)
    .sort((a, b) => b.score - a.score || b.count - a.count);

  return {
    totalRides,
    timedRides,
    zonedRides,
    timeSlots,
    bestTimeSlot: pickBestBucket(timeSlots),
    weekdays,
    bestWeekday: pickBestBucket(weekdays),
    zones,
    bestZone: pickBestBucket(zones),
  };
}
