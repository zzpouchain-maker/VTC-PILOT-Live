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
  scheduledTime: string;
  estimatedTime: string;
  scheduledSeconds: number;
  delayMinutes: number;
  platform: string | null;
  status: 'on_time' | 'delayed' | 'passed' | 'cancelled';
  isHighValue: boolean;
}

export interface TransitPeakBucket {
  slotLabel: string;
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

export interface TransitHubsPayload {
  trains: TransitTrainHub[];
  airports: TransitAirportHub[];
  flightsConfigured: boolean;
}

export const FALLBACK_TRAIN_HUBS: TransitTrainHub[] = [
  { id: 'gare-de-lyon', uic: '87686006', name: 'Paris Gare de Lyon', city: 'Paris', lat: 48.844888, lng: 2.37352 },
  { id: 'gare-du-nord', uic: '87271007', name: 'Paris Gare du Nord', city: 'Paris', lat: 48.880185, lng: 2.355151 },
  { id: 'montparnasse', uic: '87391003', name: 'Paris Montparnasse', city: 'Paris', lat: 48.841172, lng: 2.320514 },
  { id: 'lyon-part-dieu', uic: '87723197', name: 'Lyon Part-Dieu', city: 'Lyon', lat: 45.760559, lng: 4.859355 },
  { id: 'marseille-st-charles', uic: '87751008', name: 'Marseille Saint-Charles', city: 'Marseille', lat: 43.302666, lng: 5.380407 },
  { id: 'bordeaux-st-jean', uic: '87581009', name: 'Bordeaux Saint-Jean', city: 'Bordeaux', lat: 44.825873, lng: -0.556697 },
  { id: 'lille-europe', uic: '87223263', name: 'Lille Europe', city: 'Lille', lat: 50.639224, lng: 3.075796 },
  { id: 'nice-ville', uic: '87756056', name: 'Nice-Ville', city: 'Nice', lat: 43.704556, lng: 7.261904 },
];

export const FALLBACK_AIRPORT_HUBS: TransitAirportHub[] = [
  { id: 'cdg', iata: 'CDG', icao: 'LFPG', name: 'Paris Charles-de-Gaulle', city: 'Paris', lat: 49.0097, lng: 2.5479, officialUrl: 'https://www.parisaeroport.fr/passagers/vols/arrivees' },
  { id: 'ory', iata: 'ORY', icao: 'LFPO', name: 'Paris Orly', city: 'Paris', lat: 48.7262, lng: 2.3652, officialUrl: 'https://www.parisaeroport.fr/passagers/vols/arrivees' },
  { id: 'lys', iata: 'LYS', icao: 'LFLL', name: 'Lyon Saint-Exupéry', city: 'Lyon', lat: 45.7256, lng: 5.0811, officialUrl: 'https://www.lyonaeroports.com/vols-et-destinations/arrivees-en-direct' },
  { id: 'nce', iata: 'NCE', icao: 'LFMN', name: 'Nice Côte d’Azur', city: 'Nice', lat: 43.6584, lng: 7.2159, officialUrl: 'https://www.nice.aeroport.fr/passagers/vols/arrivees' },
];

export async function fetchTransitHubs(): Promise<TransitHubsPayload> {
  const resp = await fetch('/api/transit-radar/hubs');
  if (!resp.ok) {
    return {
      trains: FALLBACK_TRAIN_HUBS,
      airports: FALLBACK_AIRPORT_HUBS,
      flightsConfigured: false,
    };
  }
  return (await resp.json()) as TransitHubsPayload;
}

export async function searchTransitStations(query: string): Promise<StationSearchResult[]> {
  if (query.trim().length < 2) return [];
  const resp = await fetch(`/api/transit-radar/stations/search?q=${encodeURIComponent(query.trim())}`);
  if (!resp.ok) return [];
  const data = (await resp.json()) as { results?: StationSearchResult[] };
  return data.results || [];
}

export async function fetchTrainBoardClient(uic: string): Promise<TrainBoardResponse> {
  const resp = await fetch(`/api/transit-radar/trains?uic=${encodeURIComponent(uic)}`);
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Impossible de charger les horaires de cette gare.');
  }
  return data as TrainBoardResponse;
}

export async function fetchFlightBoardClient(iata: string): Promise<FlightBoardResponse> {
  const resp = await fetch(`/api/transit-radar/flights?iata=${encodeURIComponent(iata)}`);
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Impossible de charger les vols de cet aéroport.');
  }
  return data as FlightBoardResponse;
}

export function buildWazeHubUrl(lat?: number | null, lng?: number | null, fallbackName?: string): string {
  if (typeof lat === 'number' && typeof lng === 'number') {
    return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
  }
  return `https://waze.com/ul?q=${encodeURIComponent(fallbackName || '')}&navigate=yes`;
}

export function buildGoogleMapsHubUrl(lat?: number | null, lng?: number | null, fallbackName?: string): string {
  if (typeof lat === 'number' && typeof lng === 'number') {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fallbackName || '')}`;
}

export interface TransitLookupMatch {
  type: 'flight' | 'train';
  number: string;
  label: string;
  origin: string;
  destination: string;
  hubName: string;
  hubCode: string;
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

export async function lookupTransitNumber(
  query: string,
  preferredUic?: string
): Promise<TransitLookupResponse> {
  const params = new URLSearchParams({ q: query.trim() });
  if (preferredUic) params.set('uic', preferredUic);
  const resp = await fetch(`/api/transit-radar/lookup?${params.toString()}`);
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error || 'Impossible de rechercher ce numéro.');
  }
  return data as TransitLookupResponse;
}

