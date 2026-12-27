/**
 * Server-side Transit Radar proxy with shared in-memory TTL caching.
 *
 * - Trains (real-time, zero API key): Train Nomade (SNCF SIRI Lite estimated timetable, ODbL)
 *   Ref: https://api.trainnomade.fr/gare/{uic}.json
 * - Station search (zero API key): SNCF Open Data gares-de-voyageurs
 * - Flights (real-time, requires server-side key):
 *     Supports AVIATIONSTACK_API_KEY or AERODATABOX_RAPIDAPI_KEY (or RAPIDAPI_KEY).
 *     If no key is configured, returns { configured: false } without any fabricated data.
 */

export interface TransitTrainHub {
  id: string;
  uic: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
}

export interface TransitAirportHub {
  id: string;
  iata: string;
  icao: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
  officialUrl: string;
}

export type TransitProductType = 'highSpeed' | 'intercity' | 'regional' | 'suburban' | 'other';

export interface TransitPassage {
  id: string;
  number: string;
  product: TransitProductType;
  productLabel: string;
  origin: string;
  destination: string;
  direction: 'arrival' | 'departure';
  scheduledTime: string; // HH:MM
  estimatedTime: string; // HH:MM
  scheduledSeconds: number;
  delayMinutes: number;
  platform: string | null;
  status: 'on_time' | 'delayed' | 'passed' | 'cancelled';
  isHighValue: boolean; // TGV / Intercités / long-haul
}

export interface TransitPeakBucket {
  slotLabel: string; // e.g. "10:30"
  startSeconds: number;
  totalCount: number;
  highValueCount: number;
  delayedCount: number;
  level: 'low' | 'medium' | 'high';
}

export interface TrainBoardResponse {
  uic: string;
  stationName: string;
  source: string;
  sourceUrl: string;
  updatedAtIso: string;
  cached: boolean;
  cacheTtlSeconds: number;
  currentSeconds: number;
  arrivals: TransitPassage[];
  departures: TransitPassage[];
  peaks: TransitPeakBucket[];
  alerts: {
    delayedMajorCount: number;
    maxDelayMinutes: number;
    peakSlotLabel: string | null;
    peakSlotCount: number;
  };
}

export interface FlightBoardResponse {
  iata: string;
  airportName: string;
  configured: boolean;
  provider: 'aviationstack' | 'aerodatabox' | null;
  updatedAtIso: string;
  cached: boolean;
  cacheTtlSeconds: number;
  officialUrl: string;
  message?: string;
  arrivals: TransitPassage[];
  peaks: TransitPeakBucket[];
  alerts: {
    delayedMajorCount: number;
    maxDelayMinutes: number;
    peakSlotLabel: string | null;
    peakSlotCount: number;
  };
}

export interface StationSearchResult {
  uic: string;
  name: string;
  lat: number | null;
  lng: number | null;
  segment: string | null;
}

export const MAJOR_TRAIN_HUBS: TransitTrainHub[] = [
  { id: 'gare-de-lyon', uic: '87686006', name: 'Paris Gare de Lyon', city: 'Paris', lat: 48.844888, lng: 2.37352 },
  { id: 'gare-du-nord', uic: '87271007', name: 'Paris Gare du Nord', city: 'Paris', lat: 48.880185, lng: 2.355151 },
  { id: 'montparnasse', uic: '87391003', name: 'Paris Montparnasse', city: 'Paris', lat: 48.841172, lng: 2.320514 },
  { id: 'paris-est', uic: '87113001', name: 'Paris Est', city: 'Paris', lat: 48.876742, lng: 2.358424 },
  { id: 'saint-lazare', uic: '87384008', name: 'Paris Saint-Lazare', city: 'Paris', lat: 48.876242, lng: 2.325331 },
  { id: 'cdg-tgv', uic: '87001479', name: 'Aéroport CDG 2 TGV', city: 'Roissy', lat: 49.003652, lng: 2.570892 },
  { id: 'chessy', uic: '87111849', name: 'Marne-la-Vallée Chessy', city: 'Disneyland', lat: 48.869856, lng: 2.78272 },
  { id: 'lyon-part-dieu', uic: '87723197', name: 'Lyon Part-Dieu', city: 'Lyon', lat: 45.760559, lng: 4.859355 },
  { id: 'marseille-st-charles', uic: '87751008', name: 'Marseille Saint-Charles', city: 'Marseille', lat: 43.302666, lng: 5.380407 },
  { id: 'bordeaux-st-jean', uic: '87581009', name: 'Bordeaux Saint-Jean', city: 'Bordeaux', lat: 44.825873, lng: -0.556697 },
  { id: 'lille-europe', uic: '87223263', name: 'Lille Europe', city: 'Lille', lat: 50.639224, lng: 3.075796 },
  { id: 'lille-flandres', uic: '87286005', name: 'Lille Flandres', city: 'Lille', lat: 50.636577, lng: 3.06987 },
  { id: 'nice-ville', uic: '87756056', name: 'Nice-Ville', city: 'Nice', lat: 43.704556, lng: 7.261904 },
  { id: 'toulouse-matabiau', uic: '87611004', name: 'Toulouse Matabiau', city: 'Toulouse', lat: 43.611206, lng: 1.453616 },
  { id: 'nantes', uic: '87481002', name: 'Nantes', city: 'Nantes', lat: 47.216148, lng: -1.542356 },
  { id: 'strasbourg', uic: '87212027', name: 'Strasbourg', city: 'Strasbourg', lat: 48.584967, lng: 7.734584 },
  { id: 'rennes', uic: '87471003', name: 'Rennes', city: 'Rennes', lat: 48.103517, lng: -1.672744 },
  { id: 'montpellier-st-roch', uic: '87773002', name: 'Montpellier Saint-Roch', city: 'Montpellier', lat: 43.604738, lng: 3.880674 },
];

export const MAJOR_AIRPORT_HUBS: TransitAirportHub[] = [
  { id: 'cdg', iata: 'CDG', icao: 'LFPG', name: 'Paris Charles-de-Gaulle', city: 'Paris', lat: 49.0097, lng: 2.5479, officialUrl: 'https://www.parisaeroport.fr/passagers/vols/arrivees' },
  { id: 'ory', iata: 'ORY', icao: 'LFPO', name: 'Paris Orly', city: 'Paris', lat: 48.7262, lng: 2.3652, officialUrl: 'https://www.parisaeroport.fr/passagers/vols/arrivees' },
  { id: 'lys', iata: 'LYS', icao: 'LFLL', name: 'Lyon Saint-Exupéry', city: 'Lyon', lat: 45.7256, lng: 5.0811, officialUrl: 'https://www.lyonaeroports.com/vols-et-destinations/arrivees-en-direct' },
  { id: 'nce', iata: 'NCE', icao: 'LFMN', name: 'Nice Côte d’Azur', city: 'Nice', lat: 43.6584, lng: 7.2159, officialUrl: 'https://www.nice.aeroport.fr/passagers/vols/arrivees' },
  { id: 'mrs', iata: 'MRS', icao: 'LFML', name: 'Marseille Provence', city: 'Marseille', lat: 43.4393, lng: 5.2214, officialUrl: 'https://www.marseille.aeroport.fr/vols-et-destinations/tableau-des-vols/arrivees' },
  { id: 'tls', iata: 'TLS', icao: 'LFBO', name: 'Toulouse-Blagnac', city: 'Toulouse', lat: 43.6291, lng: 1.3638, officialUrl: 'https://www.toulouse.aeroport.fr/passagers/vols/arrivees' },
  { id: 'bod', iata: 'BOD', icao: 'LFBD', name: 'Bordeaux-Mérignac', city: 'Bordeaux', lat: 44.8283, lng: -0.7156, officialUrl: 'https://www.bordeaux.aeroport.fr/vols/arrivees' },
  { id: 'nte', iata: 'NTE', icao: 'LFRS', name: 'Nantes Atlantique', city: 'Nantes', lat: 47.1532, lng: -1.6107, officialUrl: 'https://www.nantes.aeroport.fr/fr/vols/arrivees' },
  { id: 'bva', iata: 'BVA', icao: 'LFOB', name: 'Paris Beauvais', city: 'Beauvais', lat: 49.4544, lng: 2.1128, officialUrl: 'https://www.aeroportparisbeauvais.com/passagers/les-vols/horaires-des-vols' },
  { id: 'lil', iata: 'LIL', icao: 'LFQQ', name: 'Lille-Lesquin', city: 'Lille', lat: 50.5636, lng: 3.0894, officialUrl: 'https://www.lille.aeroport.fr/vol-et-destination/arrivees/' },
  { id: 'sxb', iata: 'SXB', icao: 'LFST', name: 'Strasbourg-Entzheim', city: 'Strasbourg', lat: 48.5383, lng: 7.6282, officialUrl: 'https://www.strasbourg.aeroport.fr/passagers/vols/arrivees/' },
  { id: 'mpl', iata: 'MPL', icao: 'LFMT', name: 'Montpellier Méditerranée', city: 'Montpellier', lat: 43.5762, lng: 3.963, officialUrl: 'https://www.montpellier.aeroport.fr/vols-et-destinations/horaires-en-temps-reel/arrivees/' },
  { id: 'bsl', iata: 'BSL', icao: 'LFSB', name: 'EuroAirport Bâle-Mulhouse', city: 'Mulhouse', lat: 47.59, lng: 7.5292, officialUrl: 'https://www.euroairport.com/fr/passagers-visiteurs/arrivees-departs/arrivees.html' },
];

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const TRAIN_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes (SNCF open data — free & unlimited)
const FLIGHT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes shared across all drivers (protects API Units)
const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const trainCache = new Map<string, CacheEntry<TrainBoardResponse>>();
const flightCache = new Map<string, CacheEntry<FlightBoardResponse>>();
const inFlightFlights = new Map<string, Promise<{ status: number; body: FlightBoardResponse | { error: string } }>>();
const searchCache = new Map<string, CacheEntry<StationSearchResult[]>>();

const HTTP_USER_AGENT = 'VTC-Profit-Live/1.0 (Transit Radar)';

function formatSecondsToHHMM(totalSec: number): string {
  const normalized = ((Math.round(totalSec) % 86400) + 86400) % 86400;
  const h = Math.floor(normalized / 3600);
  const m = Math.floor((normalized % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function mapTrainProduct(raw?: string): {
  product: TransitProductType;
  label: string;
  isHighValue: boolean;
} {
  const p = (raw || '').toLowerCase();
  if (p.includes('highspeed')) {
    return { product: 'highSpeed', label: 'TGV / Grande vitesse', isHighValue: true };
  }
  if (p.includes('intercity') || p.includes('longdistance')) {
    return { product: 'intercity', label: 'Intercités', isHighValue: true };
  }
  if (p.includes('suburban')) {
    return { product: 'suburban', label: 'Transilien / RER', isHighValue: false };
  }
  if (p.includes('regional')) {
    return { product: 'regional', label: 'TER', isHighValue: false };
  }
  return { product: 'other', label: 'Train', isHighValue: false };
}

function computePeakBuckets(arrivals: TransitPassage[], currentSeconds: number): {
  peaks: TransitPeakBucket[];
  alerts: {
    delayedMajorCount: number;
    maxDelayMinutes: number;
    peakSlotLabel: string | null;
    peakSlotCount: number;
  };
} {
  const upcoming = arrivals.filter((a) => a.status !== 'passed' && a.status !== 'cancelled');
  const bucketMap = new Map<number, TransitPeakBucket>();

  for (const item of upcoming) {
    const estSeconds = item.scheduledSeconds + item.delayMinutes * 60;
    if (estSeconds < currentSeconds - 600) continue;
    const slotStart = Math.floor(estSeconds / 1800) * 1800; // 30-min buckets
    const existing = bucketMap.get(slotStart) || {
      slotLabel: formatSecondsToHHMM(slotStart),
      startSeconds: slotStart,
      totalCount: 0,
      highValueCount: 0,
      delayedCount: 0,
      level: 'low' as const,
    };
    existing.totalCount += 1;
    if (item.isHighValue) existing.highValueCount += 1;
    if (item.delayMinutes >= 10) existing.delayedCount += 1;
    bucketMap.set(slotStart, existing);
  }

  const peaks = [...bucketMap.values()]
    .sort((a, b) => a.startSeconds - b.startSeconds)
    .slice(0, 8)
    .map((b) => ({
      ...b,
      level: (
        b.totalCount >= 5 || b.highValueCount >= 3
          ? 'high'
          : b.totalCount >= 3 || b.highValueCount >= 2
            ? 'medium'
            : 'low'
      ) as 'low' | 'medium' | 'high',
    }));

  let delayedMajorCount = 0;
  let maxDelayMinutes = 0;
  for (const item of upcoming) {
    if (item.delayMinutes >= 10) delayedMajorCount += 1;
    if (item.delayMinutes > maxDelayMinutes) maxDelayMinutes = item.delayMinutes;
  }

  let peakSlotLabel: string | null = null;
  let peakSlotCount = 0;
  for (const b of peaks) {
    if (b.totalCount > peakSlotCount) {
      peakSlotCount = b.totalCount;
      peakSlotLabel = b.slotLabel;
    }
  }

  return {
    peaks,
    alerts: {
      delayedMajorCount,
      maxDelayMinutes,
      peakSlotLabel,
      peakSlotCount,
    },
  };
}

interface TrainNomadePassage {
  n?: string;
  a?: number;
  d?: number;
  ra?: number;
  rd?: number;
  v?: string;
  p?: number;
  pr?: string;
  o?: string;
  de?: string;
  s?: string;
  sup?: number | boolean;
  c?: number | boolean;
  annule?: number | boolean;
}

interface TrainNomadePayload {
  source?: string;
  source_url?: string;
  verifie_le?: string;
  collecte_le?: string;
  maintenant_s?: number;
  noms?: Record<string, string>;
  passages?: TrainNomadePassage[];
}

export async function fetchTrainBoard(uicRaw: string): Promise<{
  status: number;
  body: TrainBoardResponse | { error: string };
}> {
  const uic = (uicRaw || '').trim().replace(/\D/g, '');
  if (!/^\d{7,9}$/.test(uic)) {
    return { status: 400, body: { error: 'Code UIC de gare invalide.' } };
  }

  const now = Date.now();
  const cachedEntry = trainCache.get(uic);
  if (cachedEntry && cachedEntry.expiresAt > now) {
    return {
      status: 200,
      body: { ...cachedEntry.value, cached: true },
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(`https://api.trainnomade.fr/gare/${uic}.json`, {
      headers: {
        'User-Agent': HTTP_USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return {
        status: resp.status === 404 ? 404 : 502,
        body: {
          error:
            resp.status === 404
              ? 'Aucune donnée temps réel disponible pour cette gare.'
              : 'Service horaires SNCF momentanément indisponible.',
        },
      };
    }

    const raw = (await resp.json()) as TrainNomadePayload;
    const names = raw.noms || {};
    const stationName =
      names[uic] ||
      MAJOR_TRAIN_HUBS.find((h) => h.uic === uic)?.name ||
      `Gare ${uic}`;
    const currentSeconds = typeof raw.maintenant_s === 'number' ? raw.maintenant_s : 0;

    const arrivals: TransitPassage[] = [];
    const departures: TransitPassage[] = [];

    for (const p of raw.passages || []) {
      const prod = mapTrainProduct(p.pr);
      const origin = (p.o && names[p.o]) || 'Origine inconnue';
      const destination = (p.de && names[p.de]) || stationName;
      const isCancelled = Boolean(p.sup || p.c || p.annule);
      const isPassed = p.p === 1;
      const platform = p.v ? String(p.v) : null;
      const trainNum = p.n ? String(p.n) : '';

      if (typeof p.a === 'number') {
        const delayMin = typeof p.ra === 'number' ? Math.max(0, Math.round(p.ra / 60)) : 0;
        const estSec = p.a + delayMin * 60;
        const status: TransitPassage['status'] = isCancelled
          ? 'cancelled'
          : isPassed
            ? 'passed'
            : delayMin >= 3
              ? 'delayed'
              : 'on_time';
        arrivals.push({
          id: `arr-${trainNum}-${p.a}-${p.o || ''}`,
          number: trainNum,
          product: prod.product,
          productLabel: prod.label,
          origin,
          destination,
          direction: 'arrival',
          scheduledTime: formatSecondsToHHMM(p.a),
          estimatedTime: formatSecondsToHHMM(estSec),
          scheduledSeconds: p.a,
          delayMinutes: delayMin,
          platform,
          status,
          isHighValue: prod.isHighValue,
        });
      }

      if (typeof p.d === 'number') {
        const delayMin = typeof p.rd === 'number' ? Math.max(0, Math.round(p.rd / 60)) : 0;
        const estSec = p.d + delayMin * 60;
        const status: TransitPassage['status'] = isCancelled
          ? 'cancelled'
          : isPassed
            ? 'passed'
            : delayMin >= 3
              ? 'delayed'
              : 'on_time';
        departures.push({
          id: `dep-${trainNum}-${p.d}-${p.de || ''}`,
          number: trainNum,
          product: prod.product,
          productLabel: prod.label,
          origin,
          destination,
          direction: 'departure',
          scheduledTime: formatSecondsToHHMM(p.d),
          estimatedTime: formatSecondsToHHMM(estSec),
          scheduledSeconds: p.d,
          delayMinutes: delayMin,
          platform,
          status,
          isHighValue: prod.isHighValue,
        });
      }
    }

    arrivals.sort((a, b) => a.scheduledSeconds - b.scheduledSeconds);
    departures.sort((a, b) => a.scheduledSeconds - b.scheduledSeconds);

    const { peaks, alerts } = computePeakBuckets(arrivals, currentSeconds);

    const result: TrainBoardResponse = {
      uic,
      stationName,
      source: raw.source || 'SNCF, SIRI Lite (transport.data.gouv.fr, ODbL)',
      sourceUrl: raw.source_url || 'https://transport.data.gouv.fr/datasets/horaires-sncf',
      updatedAtIso: raw.verifie_le || raw.collecte_le || new Date().toISOString(),
      cached: false,
      cacheTtlSeconds: Math.round(TRAIN_CACHE_TTL_MS / 1000),
      currentSeconds,
      arrivals,
      departures,
      peaks,
      alerts,
    };

    trainCache.set(uic, { value: result, expiresAt: now + TRAIN_CACHE_TTL_MS });
    return { status: 200, body: result };
  } catch {
    return {
      status: 502,
      body: { error: 'Impossible de joindre le flux temps réel SNCF pour le moment.' },
    };
  }
}

export async function searchSncfStations(queryRaw: string): Promise<StationSearchResult[]> {
  const query = (queryRaw || '').trim();
  if (query.length < 2) return [];
  const cacheKey = query.toLowerCase();
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  try {
    const safe = query.replace(/["'\\]/g, ' ').trim();
    const params = new URLSearchParams({
      where: `search(nom, "${safe}")`,
      limit: '10',
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(
      `https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/gares-de-voyageurs/records?${params.toString()}`,
      {
        headers: { 'User-Agent': HTTP_USER_AGENT },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = (await resp.json()) as {
      results?: Array<{
        nom?: string;
        codes_uic?: string;
        segment_drg?: string;
        position_geographique?: { lat?: number; lon?: number };
      }>;
    };

    const items: StationSearchResult[] = [];
    for (const r of json.results || []) {
      const firstUic = (r.codes_uic || '').split(';')[0]?.trim().replace(/\D/g, '');
      if (!firstUic || !r.nom) continue;
      items.push({
        uic: firstUic,
        name: r.nom,
        lat: typeof r.position_geographique?.lat === 'number' ? r.position_geographique.lat : null,
        lng: typeof r.position_geographique?.lon === 'number' ? r.position_geographique.lon : null,
        segment: r.segment_drg || null,
      });
    }

    searchCache.set(cacheKey, { value: items, expiresAt: now + SEARCH_CACHE_TTL_MS });
    return items;
  } catch {
    return [];
  }
}

function getParisCurrentSeconds(): number {
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return h * 3600 + m * 60;
}

function parseIsoToParisSeconds(iso?: string | null): { time: string; seconds: number; ms: number } | null {
  if (!iso) return null;
  // AeroDataBox uses "YYYY-MM-DD HH:MMZ" or "YYYY-MM-DD HH:MM+01:00" — normalize to ISO-8601
  const normalized = iso.trim().replace(/^(\d{4}-\d{2}-\d{2})\s+/, '$1T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return {
    time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    seconds: h * 3600 + m * 60,
    ms: d.getTime(),
  };
}

export async function fetchFlightBoard(iataRaw: string): Promise<{
  status: number;
  body: FlightBoardResponse | { error: string };
}> {
  const iata = (iataRaw || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(iata)) {
    return { status: 400, body: { error: 'Code IATA aéroport invalide.' } };
  }

  const hub = MAJOR_AIRPORT_HUBS.find((a) => a.iata === iata);
  const airportName = hub?.name || `Aéroport ${iata}`;
  const officialUrl =
    hub?.officialUrl || `https://www.google.com/search?q=arrivees+vols+${iata}`;

  const aviationStackKey = (process.env.AVIATIONSTACK_API_KEY || '').trim();
  const rapidApiKey = (
    process.env.AERODATABOX_RAPIDAPI_KEY ||
    process.env.RAPIDAPI_KEY ||
    ''
  ).trim();

  if (!aviationStackKey && !rapidApiKey) {
    return {
      status: 200,
      body: {
        iata,
        airportName,
        configured: false,
        provider: null,
        updatedAtIso: new Date().toISOString(),
        cached: false,
        cacheTtlSeconds: Math.round(FLIGHT_CACHE_TTL_MS / 1000),
        officialUrl,
        message:
          'Le flux vols en direct nécessite une clé serveur AVIATIONSTACK_API_KEY ou AERODATABOX_RAPIDAPI_KEY dans les secrets. En attendant, accédez directement au tableau officiel de l’aéroport ci-dessous.',
        arrivals: [],
        peaks: [],
        alerts: {
          delayedMajorCount: 0,
          maxDelayMinutes: 0,
          peakSlotLabel: null,
          peakSlotCount: 0,
        },
      },
    };
  }

  const now = Date.now();
  const cachedEntry = flightCache.get(iata);
  if (cachedEntry && cachedEntry.expiresAt > now) {
    return {
      status: 200,
      body: { ...cachedEntry.value, cached: true },
    };
  }

  // Coalesce concurrent requests for the same airport into a single upstream API call
  const existingFlightPromise = inFlightFlights.get(iata);
  if (existingFlightPromise) {
    return existingFlightPromise;
  }

  const currentSeconds = getParisCurrentSeconds();

  const requestPromise = (async (): Promise<{
    status: number;
    body: FlightBoardResponse | { error: string };
  }> => {
  try {
    const arrivals: TransitPassage[] = [];
    let provider: 'aviationstack' | 'aerodatabox' = 'aviationstack';

    if (rapidApiKey) {
      provider = 'aerodatabox';
      // 10h window (600 min) gives far more flights for the exact same single API call cost
      const url = `https://aerodatabox.p.rapidapi.com/flights/airports/iata/${iata}?offsetMinutes=-30&durationMinutes=600&withLeg=true&direction=Arrival&withCancelled=true&withCodeshared=false`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch(url, {
        headers: {
          'X-RapidAPI-Key': rapidApiKey,
          'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        return {
          status: 502,
          body: {
            error:
              resp.status === 401 || resp.status === 403
                ? 'Clé AeroDataBox refusée ou abonnement non activé sur RapidAPI.'
                : resp.status === 429
                  ? 'Quota AeroDataBox atteint pour ce mois.'
                  : `Flux aéroport AeroDataBox indisponible (code ${resp.status}).`,
          },
        };
      }
      if (resp.status === 204) {
        // Valid response with no flights in the current window
        const emptyResult: FlightBoardResponse = {
          iata,
          airportName,
          configured: true,
          provider,
          updatedAtIso: new Date().toISOString(),
          cached: false,
          cacheTtlSeconds: Math.round(FLIGHT_CACHE_TTL_MS / 1000),
          officialUrl,
          arrivals: [],
          peaks: [],
          alerts: { delayedMajorCount: 0, maxDelayMinutes: 0, peakSlotLabel: null, peakSlotCount: 0 },
        };
        flightCache.set(iata, { value: emptyResult, expiresAt: now + FLIGHT_CACHE_TTL_MS });
        return { status: 200, body: emptyResult };
      }

      type AeroLeg = {
        airport?: { name?: string; iata?: string };
        scheduledTime?: { utc?: string; local?: string };
        revisedTime?: { utc?: string; local?: string };
        predictedTime?: { utc?: string; local?: string };
        runwayTime?: { utc?: string; local?: string };
        terminal?: string;
        gate?: string;
      };
      const data = (await resp.json()) as {
        arrivals?: Array<{
          number?: string;
          status?: string;
          isCargo?: boolean;
          airline?: { name?: string };
          movement?: AeroLeg;
          arrival?: AeroLeg;
          departure?: AeroLeg;
        }>;
      };

      const CARGO_AIRLINE_RE =
        /\b(fedex|federal express|ups\b|dhl|amazon air|cargolux|tnt\b|cargo|swiftair|atlas air|kalitta)\b/i;

      for (const fl of data.arrivals || []) {
        if (fl.isCargo) continue;
        const airlineName = fl.airline?.name || '';
        if (CARGO_AIRLINE_RE.test(airlineName)) continue;
        // withLeg=true returns `arrival` & `departure`; withLeg=false returns `movement`
        const arrLeg = fl.arrival || fl.movement;
        const depLeg = fl.departure;
        const schedIso = arrLeg?.scheduledTime?.utc || arrLeg?.scheduledTime?.local;
        const revIso =
          arrLeg?.revisedTime?.utc ||
          arrLeg?.revisedTime?.local ||
          arrLeg?.predictedTime?.utc ||
          arrLeg?.predictedTime?.local;
        const schedParsed = parseIsoToParisSeconds(schedIso);
        if (!schedParsed) continue;
        const revParsed = parseIsoToParisSeconds(revIso);
        const delayMin = revParsed
          ? Math.max(0, Math.round((revParsed.ms - schedParsed.ms) / 60000))
          : 0;
        const statusRaw = (fl.status || '').toLowerCase();
        const status: TransitPassage['status'] = statusRaw.includes('cancel')
          ? 'cancelled'
          : statusRaw.includes('arrived') || statusRaw.includes('landed')
            ? 'passed'
            : delayMin >= 5
              ? 'delayed'
              : 'on_time';
        arrivals.push({
          id: `fl-${fl.number || ''}-${schedParsed.seconds}`,
          number: fl.number || 'Vol',
          product: 'highSpeed',
          productLabel: fl.airline?.name || 'Vol commercial',
          origin:
            depLeg?.airport?.name ||
            depLeg?.airport?.iata ||
            fl.movement?.airport?.name ||
            fl.movement?.airport?.iata ||
            'Provenance inconnue',
          destination: airportName,
          direction: 'arrival',
          scheduledTime: schedParsed.time,
          estimatedTime: revParsed ? revParsed.time : schedParsed.time,
          scheduledSeconds: schedParsed.seconds,
          delayMinutes: delayMin,
          platform: arrLeg?.terminal ? `T${arrLeg.terminal}` : null,
          status,
          isHighValue: true,
        });
      }
    } else {
      provider = 'aviationstack';
      const url = `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(aviationStackKey)}&arr_iata=${iata}&limit=40`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!resp.ok) {
        return {
          status: 502,
          body: { error: 'Flux aéroport AviationStack momentanément indisponible.' },
        };
      }
      const data = (await resp.json()) as {
        data?: Array<{
          flight_status?: string;
          airline?: { name?: string };
          flight?: { iata?: string; number?: string };
          departure?: { airport?: string; iata?: string };
          arrival?: {
            scheduled?: string;
            estimated?: string;
            delay?: number | null;
            terminal?: string | null;
          };
        }>;
      };

      for (const fl of data.data || []) {
        const schedParsed = parseIsoToParisSeconds(fl.arrival?.scheduled);
        if (!schedParsed) continue;
        const estParsed = parseIsoToParisSeconds(fl.arrival?.estimated);
        const delayMin =
          typeof fl.arrival?.delay === 'number' ? Math.max(0, Math.round(fl.arrival.delay)) : 0;
        const statusRaw = (fl.flight_status || '').toLowerCase();
        const status: TransitPassage['status'] = statusRaw.includes('cancel')
          ? 'cancelled'
          : statusRaw.includes('landed')
            ? 'passed'
            : delayMin >= 5
              ? 'delayed'
              : 'on_time';
        arrivals.push({
          id: `fl-${fl.flight?.iata || fl.flight?.number || ''}-${schedParsed.seconds}`,
          number: fl.flight?.iata || fl.flight?.number || 'Vol',
          product: 'highSpeed',
          productLabel: fl.airline?.name || 'Vol commercial',
          origin: fl.departure?.airport || fl.departure?.iata || 'Provenance inconnue',
          destination: airportName,
          direction: 'arrival',
          scheduledTime: schedParsed.time,
          estimatedTime: estParsed ? estParsed.time : schedParsed.time,
          scheduledSeconds: schedParsed.seconds,
          delayMinutes: delayMin,
          platform: fl.arrival?.terminal ? `T${fl.arrival.terminal}` : null,
          status,
          isHighValue: true,
        });
      }
    }

    arrivals.sort((a, b) => a.scheduledSeconds - b.scheduledSeconds);
    const { peaks, alerts } = computePeakBuckets(arrivals, currentSeconds);

    const result: FlightBoardResponse = {
      iata,
      airportName,
      configured: true,
      provider,
      updatedAtIso: new Date().toISOString(),
      cached: false,
      cacheTtlSeconds: Math.round(FLIGHT_CACHE_TTL_MS / 1000),
      officialUrl,
      arrivals,
      peaks,
      alerts,
    };

    flightCache.set(iata, { value: result, expiresAt: now + FLIGHT_CACHE_TTL_MS });
    return { status: 200, body: result };
  } catch {
    return {
      status: 502,
      body: { error: 'Impossible de joindre le flux vols en direct.' },
    };
  } finally {
    inFlightFlights.delete(iata);
  }
  })();

  inFlightFlights.set(iata, requestPromise);
  return requestPromise;
}

export interface TransitLookupMatch {
  type: 'flight' | 'train';
  number: string;
  label: string; // Airline name or train product (TGV, TER, etc.)
  origin: string;
  destination: string;
  hubName: string;
  hubCode: string; // IATA or UIC
  hubLat?: number | null;
  hubLng?: number | null;
  direction: 'arrival' | 'departure';
  scheduledTime: string;
  estimatedTime: string;
  delayMinutes: number;
  terminalOrTrack: string | null;
  baggageBelt?: string | null;
  status: 'on_time' | 'delayed' | 'passed' | 'cancelled';
  statusLabel?: string;
}

export interface TransitLookupResponse {
  query: string;
  detectedType: 'flight' | 'train';
  configured: boolean;
  cached: boolean;
  matches: TransitLookupMatch[];
  message?: string;
}

const lookupCache = new Map<string, CacheEntry<TransitLookupResponse>>();
const LOOKUP_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes shared across all drivers

function normalizeFlightNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeTrainNumber(raw: string): string {
  return raw.replace(/\D/g, '');
}

function detectLookupType(query: string, hint?: string): 'flight' | 'train' {
  if (hint === 'flight' || hint === 'train') return hint;
  const trimmed = query.trim().toUpperCase();
  // Flight numbers have letters (e.g. AF123, AF 123, U24041, DL152)
  if (/^[A-Z0-9]{2}\s*\d{1,4}[A-Z]?$/.test(trimmed) && /[A-Z]/.test(trimmed.slice(0, 2))) {
    return 'flight';
  }
  return 'train';
}

export async function lookupFlightOrTrain(params: {
  query: string;
  typeHint?: string;
  preferredUic?: string;
}): Promise<{ status: number; body: TransitLookupResponse | { error: string } }> {
  const rawQuery = (params.query || '').trim();
  if (rawQuery.length < 2) {
    return { status: 400, body: { error: 'Saisissez un numéro de vol (ex. AF123) ou de train (ex. 6250).' } };
  }

  const detectedType = detectLookupType(rawQuery, params.typeHint);
  const now = Date.now();

  if (detectedType === 'flight') {
    const flightNo = normalizeFlightNumber(rawQuery);
    if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(flightNo)) {
      return {
        status: 400,
        body: { error: 'Format de vol invalide. Exemple : AF123, DL152 ou EZY4021.' },
      };
    }

    const cacheKey = `flight:${flightNo}`;
    const cached = lookupCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { status: 200, body: { ...cached.value, cached: true } };
    }

    const aviationStackKey = (process.env.AVIATIONSTACK_API_KEY || '').trim();
    const rapidApiKey = (
      process.env.AERODATABOX_RAPIDAPI_KEY ||
      process.env.RAPIDAPI_KEY ||
      ''
    ).trim();

    if (!rapidApiKey && !aviationStackKey) {
      return {
        status: 200,
        body: {
          query: flightNo,
          detectedType: 'flight',
          configured: false,
          cached: false,
          matches: [],
          message:
            'Aucune clé serveur vols (AERODATABOX_RAPIDAPI_KEY ou AVIATIONSTACK_API_KEY) détectée.',
        },
      };
    }

    try {
      const matches: TransitLookupMatch[] = [];

      if (rapidApiKey) {
        const url = `https://aerodatabox.p.rapidapi.com/flights/number/${encodeURIComponent(flightNo)}?withAircraftImage=false&withLocation=false`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const resp = await fetch(url, {
          headers: {
            'X-RapidAPI-Key': rapidApiKey,
            'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com',
          },
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (resp.status === 204 || resp.status === 404) {
          const empty: TransitLookupResponse = {
            query: flightNo,
            detectedType: 'flight',
            configured: true,
            cached: false,
            matches: [],
            message: `Aucun vol trouvé aujourd’hui pour ${flightNo}.`,
          };
          lookupCache.set(cacheKey, { value: empty, expiresAt: now + 60_000 });
          return { status: 200, body: empty };
        }
        if (!resp.ok) {
          return {
            status: 502,
            body: {
              error:
                resp.status === 429
                  ? 'Quota AeroDataBox atteint.'
                  : `Impossible de rechercher ce vol (code ${resp.status}).`,
            },
          };
        }

        type AeroFlightItem = {
          number?: string;
          status?: string;
          airline?: { name?: string };
          departure?: {
            airport?: { name?: string; iata?: string; location?: { lat?: number; lon?: number } };
            scheduledTime?: { utc?: string; local?: string };
            terminal?: string;
          };
          arrival?: {
            airport?: { name?: string; iata?: string; location?: { lat?: number; lon?: number } };
            scheduledTime?: { utc?: string; local?: string };
            revisedTime?: { utc?: string; local?: string };
            predictedTime?: { utc?: string; local?: string };
            terminal?: string;
            baggageBelt?: string;
          };
        };

        const items = (await resp.json()) as AeroFlightItem[];
        for (const fl of Array.isArray(items) ? items : []) {
          const arr = fl.arrival;
          const dep = fl.departure;
          const schedIso = arr?.scheduledTime?.utc || arr?.scheduledTime?.local;
          const revIso =
            arr?.revisedTime?.utc ||
            arr?.revisedTime?.local ||
            arr?.predictedTime?.utc ||
            arr?.predictedTime?.local;
          const schedParsed = parseIsoToParisSeconds(schedIso);
          const revParsed = parseIsoToParisSeconds(revIso);
          const delayMin =
            schedParsed && revParsed
              ? Math.max(0, Math.round((revParsed.ms - schedParsed.ms) / 60000))
              : 0;
          const statusRaw = (fl.status || '').toLowerCase();
          const status: TransitLookupMatch['status'] = statusRaw.includes('cancel')
            ? 'cancelled'
            : statusRaw.includes('arrived') || statusRaw.includes('landed')
              ? 'passed'
              : delayMin >= 5
                ? 'delayed'
                : 'on_time';

          const arrIata = (arr?.airport?.iata || '').toUpperCase();
          const knownHub = MAJOR_AIRPORT_HUBS.find((h) => h.iata === arrIata);

          matches.push({
            type: 'flight',
            number: fl.number || flightNo,
            label: fl.airline?.name || 'Vol commercial',
            origin: dep?.airport?.name || dep?.airport?.iata || 'Origine inconnue',
            destination: arr?.airport?.name || arrIata || 'Destination inconnue',
            hubName: knownHub?.name || arr?.airport?.name || arrIata || flightNo,
            hubCode: arrIata || '',
            hubLat: knownHub?.lat ?? arr?.airport?.location?.lat ?? null,
            hubLng: knownHub?.lng ?? arr?.airport?.location?.lon ?? null,
            direction: 'arrival',
            scheduledTime: schedParsed?.time || '—',
            estimatedTime: revParsed?.time || schedParsed?.time || '—',
            delayMinutes: delayMin,
            terminalOrTrack: arr?.terminal ? `Terminal ${arr.terminal}` : null,
            baggageBelt: arr?.baggageBelt || null,
            status,
            statusLabel: fl.status || undefined,
          });
        }
      } else {
        const url = `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(aviationStackKey)}&flight_iata=${encodeURIComponent(flightNo)}&limit=5`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const resp = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!resp.ok) {
          return { status: 502, body: { error: 'Recherche AviationStack indisponible.' } };
        }
        const data = (await resp.json()) as {
          data?: Array<{
            flight_status?: string;
            airline?: { name?: string };
            flight?: { iata?: string };
            departure?: { airport?: string; iata?: string };
            arrival?: {
              airport?: string;
              iata?: string;
              scheduled?: string;
              estimated?: string;
              delay?: number | null;
              terminal?: string | null;
              baggage?: string | null;
            };
          }>;
        };
        for (const fl of data.data || []) {
          const schedParsed = parseIsoToParisSeconds(fl.arrival?.scheduled);
          const estParsed = parseIsoToParisSeconds(fl.arrival?.estimated);
          const delayMin =
            typeof fl.arrival?.delay === 'number' ? Math.max(0, Math.round(fl.arrival.delay)) : 0;
          const statusRaw = (fl.flight_status || '').toLowerCase();
          const status: TransitLookupMatch['status'] = statusRaw.includes('cancel')
            ? 'cancelled'
            : statusRaw.includes('landed')
              ? 'passed'
              : delayMin >= 5
                ? 'delayed'
                : 'on_time';
          const arrIata = (fl.arrival?.iata || '').toUpperCase();
          const knownHub = MAJOR_AIRPORT_HUBS.find((h) => h.iata === arrIata);

          matches.push({
            type: 'flight',
            number: fl.flight?.iata || flightNo,
            label: fl.airline?.name || 'Vol commercial',
            origin: fl.departure?.airport || fl.departure?.iata || 'Origine inconnue',
            destination: fl.arrival?.airport || arrIata || 'Destination inconnue',
            hubName: knownHub?.name || fl.arrival?.airport || arrIata || flightNo,
            hubCode: arrIata,
            hubLat: knownHub?.lat ?? null,
            hubLng: knownHub?.lng ?? null,
            direction: 'arrival',
            scheduledTime: schedParsed?.time || '—',
            estimatedTime: estParsed?.time || schedParsed?.time || '—',
            delayMinutes: delayMin,
            terminalOrTrack: fl.arrival?.terminal ? `Terminal ${fl.arrival.terminal}` : null,
            baggageBelt: fl.arrival?.baggage || null,
            status,
            statusLabel: fl.flight_status || undefined,
          });
        }
      }

      const result: TransitLookupResponse = {
        query: flightNo,
        detectedType: 'flight',
        configured: true,
        cached: false,
        matches,
        message:
          matches.length === 0 ? `Aucun vol actif trouvé aujourd’hui pour ${flightNo}.` : undefined,
      };
      lookupCache.set(cacheKey, { value: result, expiresAt: now + LOOKUP_CACHE_TTL_MS });
      return { status: 200, body: result };
    } catch {
      return { status: 502, body: { error: 'Impossible de joindre le service vols pour ce numéro.' } };
    }
  }

  // Train lookup: scan preferred station + major French hubs (all backed by 3-min shared cache!)
  const trainNo = normalizeTrainNumber(rawQuery);
  if (trainNo.length < 2) {
    return {
      status: 400,
      body: { error: 'Saisissez un numéro de train (ex. 6250, 7027) ou un vol (ex. AF123).' },
    };
  }

  const preferredUic = (params.preferredUic || '').replace(/\D/g, '');
  const cacheKey = `train:${trainNo}:${preferredUic}`;
  const cached = lookupCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { status: 200, body: { ...cached.value, cached: true } };
  }

  const hubOrder: Array<{ uic: string; name: string; lat?: number; lng?: number }> = [];
  const seenUic = new Set<string>();
  const addHub = (h: { uic: string; name: string; lat?: number; lng?: number }) => {
    if (!h.uic || seenUic.has(h.uic)) return;
    seenUic.add(h.uic);
    hubOrder.push(h);
  };

  if (preferredUic) {
    const matchHub = MAJOR_TRAIN_HUBS.find((h) => h.uic === preferredUic);
    addHub(matchHub || { uic: preferredUic, name: `Gare ${preferredUic}` });
  }
  for (const h of MAJOR_TRAIN_HUBS) addHub(h);

  const boards = await Promise.allSettled(hubOrder.map((h) => fetchTrainBoard(h.uic)));
  const matches: TransitLookupMatch[] = [];

  for (let i = 0; i < boards.length; i += 1) {
    const settled = boards[i];
    const hub = hubOrder[i];
    if (settled.status !== 'fulfilled' || settled.value.status !== 200) continue;
    const board = settled.value.body as TrainBoardResponse;
    if (!board || !Array.isArray(board.arrivals)) continue;

    for (const p of [...board.arrivals, ...board.departures]) {
      const pNum = normalizeTrainNumber(p.number);
      if (pNum === trainNo) {
        matches.push({
          type: 'train',
          number: p.number,
          label: p.productLabel,
          origin: p.origin,
          destination: p.destination,
          hubName: board.stationName,
          hubCode: board.uic,
          hubLat: hub.lat ?? null,
          hubLng: hub.lng ?? null,
          direction: p.direction,
          scheduledTime: p.scheduledTime,
          estimatedTime: p.estimatedTime,
          delayMinutes: p.delayMinutes,
          terminalOrTrack: p.platform ? `Voie ${p.platform}` : null,
          status: p.status,
        });
      }
    }
  }

  // Deduplicate exact same hub + direction + time
  const deduped: TransitLookupMatch[] = [];
  const seenKeys = new Set<string>();
  for (const m of matches) {
    const k = `${m.hubCode}-${m.direction}-${m.scheduledTime}`;
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    deduped.push(m);
  }

  const result: TransitLookupResponse = {
    query: trainNo,
    detectedType: 'train',
    configured: true,
    cached: false,
    matches: deduped,
    message:
      deduped.length === 0
        ? `Train n° ${trainNo} non trouvé sur la fenêtre en cours (-30 min à +3 h) des grandes gares. Sélectionnez sa gare si c’est un TER local.`
        : undefined,
  };
  lookupCache.set(cacheKey, { value: result, expiresAt: now + 90_000 });
  return { status: 200, body: result };
}

