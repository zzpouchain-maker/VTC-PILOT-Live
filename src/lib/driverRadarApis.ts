export type FuelType = 'gazole' | 'e10' | 'sp98' | 'sp95' | 'e85' | 'gplc';

export const FUEL_LABELS: Record<FuelType, string> = {
  gazole: 'Gazole',
  e10: 'SP95-E10',
  sp98: 'SP98',
  sp95: 'SP95',
  e85: 'E85',
  gplc: 'GPLc',
};

export interface FuelPriceInfo {
  price: number;
  updatedAt: string | null;
}

export interface FuelStation {
  id: string;
  brandName: string | null;
  brandShortName: string | null;
  stationName: string | null;
  adresse: string;
  cp: string;
  ville: string;
  lat: number;
  lng: number;
  distanceKm: number;
  automate24: boolean;
  prices: Partial<Record<FuelType, FuelPriceInfo>>;
  unavailable: string[];
}

export type EventCategory = 'concert' | 'sport' | 'salon' | 'festival' | 'spectacle' | 'culture';
export type AffluenceLevel = 'forte' | 'moyenne' | 'locale';

export interface LocalEventTiming {
  begin: string;
  end: string;
}

export interface LocalEvent {
  uid: string;
  title: string;
  venue: string;
  address: string;
  city: string;
  postalCode: string;
  lat: number;
  lng: number;
  distanceKm: number;
  category: EventCategory;
  categoryLabel: string;
  affluence: AffluenceLevel;
  affluenceHint: string;
  nextTiming: LocalEventTiming;
  daterangeText: string;
  url: string | null;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface CitySuggestion {
  code: string;
  name: string;
  postalCode: string;
  department: string;
  lat: number;
  lng: number;
  label: string;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export async function searchFrenchCities(
  query: string,
  signal?: AbortSignal
): Promise<CitySuggestion[]> {
  const clean = query.trim();
  if (!clean) return [];

  const isPostalCode = /^\d{5}$/.test(clean);
  const params = new URLSearchParams({
    fields: 'nom,codesPostaux,centre,departement',
    boost: 'population',
    limit: '15',
  });
  if (isPostalCode) {
    params.set('codePostal', clean);
  } else {
    params.set('nom', clean);
  }

  const url = `https://geo.api.gouv.fr/communes?${params.toString()}`;
  const res = await fetch(url, { signal });
  if (!res.ok) return [];

  const rows = (await res.json()) as Array<{
    code?: string;
    nom?: string;
    codesPostaux?: string[];
    centre?: { coordinates?: [number, number] };
    departement?: { code?: string; nom?: string };
  }>;

  const normQuery = normalizeText(clean);
  const mapped: Array<CitySuggestion & { startsExact: boolean }> = [];

  for (const row of rows) {
    const coords = row.centre?.coordinates;
    if (!row.nom || !coords || coords.length < 2) continue;
    const postalCode = row.codesPostaux?.[0] || '';
    const deptCode = row.departement?.code || postalCode.slice(0, 2);
    const label = postalCode ? `${row.nom} (${postalCode})` : row.nom;
    const startsExact = normalizeText(row.nom).startsWith(normQuery);

    mapped.push({
      code: row.code || `${row.nom}-${postalCode}`,
      name: row.nom,
      postalCode,
      department: row.departement?.nom || deptCode,
      lng: Number(coords[0]),
      lat: Number(coords[1]),
      label,
      startsExact,
    });
  }

  if (!isPostalCode) {
    mapped.sort((a, b) => {
      if (a.startsExact !== b.startsExact) return a.startsExact ? -1 : 1;
      return 0;
    });
  }

  return mapped.slice(0, 8).map(({ startsExact: _s, ...item }) => item);
}

export async function geocodeFrenchLocation(
  query: string
): Promise<{ lat: number; lng: number; label: string } | null> {
  const clean = query.trim();
  if (!clean) return null;

  const url = `https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(clean)}&limit=1`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Impossible de localiser cette ville ou adresse.');
  }
  const data = (await res.json()) as {
    features?: Array<{
      geometry?: { coordinates?: [number, number] };
      properties?: { label?: string; city?: string };
    }>;
  };

  const first = data.features?.[0];
  const coords = first?.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;

  return {
    lng: Number(coords[0]),
    lat: Number(coords[1]),
    label: first?.properties?.label || first?.properties?.city || clean,
  };
}

interface RawFuelRecord {
  id?: string | number;
  adresse?: string;
  cp?: string;
  ville?: string;
  horaires?: string | null;
  horaires_automate_24_24?: string | null;
  geom?: { lat?: number; lon?: number } | null;
  gazole_prix?: number | null;
  gazole_maj?: string | null;
  e10_prix?: number | null;
  e10_maj?: string | null;
  sp98_prix?: number | null;
  sp98_maj?: string | null;
  sp95_prix?: number | null;
  sp95_maj?: string | null;
  e85_prix?: number | null;
  e85_maj?: string | null;
  gplc_prix?: number | null;
  gplc_maj?: string | null;
  carburants_indisponibles?: string[] | null;
}

interface RawBrandStation {
  id?: string | number;
  name?: string | null;
  Brand?: {
    name?: string | null;
    shortName?: string | null;
  } | null;
}

async function fetchStationBrandDirectory(
  lat: number,
  lng: number
): Promise<Map<string, { brandName: string | null; brandShortName: string | null; stationName: string | null }>> {
  const directory = new Map<
    string,
    { brandName: string | null; brandShortName: string | null; stationName: string | null }
  >();

  try {
    const ranges = ['station=1-20', 'station=21-40', 'station=41-60', 'station=61-80'];
    const responses = await Promise.all(
      ranges.map((range) =>
        fetch(`https://api.prix-carburants.2aaz.fr/stations/around/${lat},${lng}`, {
          headers: { Range: range },
        })
          .then((r) => (r.ok ? (r.json() as Promise<RawBrandStation[]>) : []))
          .catch(() => [] as RawBrandStation[])
      )
    );

    for (const batch of responses) {
      if (!Array.isArray(batch)) continue;
      for (const item of batch) {
        if (!item?.id) continue;
        directory.set(String(item.id), {
          brandName: item.Brand?.name?.trim() || null,
          brandShortName: item.Brand?.shortName?.trim() || null,
          stationName: item.name?.trim() || null,
        });
      }
    }
  } catch {
    // Graceful degradation: prices still display without brand enrichment
  }

  return directory;
}

export async function fetchNearbyFuelStations(
  lat: number,
  lng: number,
  radiusKm: number
): Promise<FuelStation[]> {
  const where = `within_distance(geom, GEOM'POINT(${lng} ${lat})', ${radiusKm}km)`;
  const params = new URLSearchParams({
    where,
    limit: '60',
  });

  const url = `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?${params.toString()}`;
  const [res, brandDirectory] = await Promise.all([
    fetch(url),
    fetchStationBrandDirectory(lat, lng),
  ]);

  if (!res.ok) {
    throw new Error('Service public des prix carburants momentanément indisponible.');
  }

  const json = (await res.json()) as { results?: RawFuelRecord[] };
  const rows = json.results ?? [];

  const stations: FuelStation[] = [];
  for (const row of rows) {
    const sLat = row.geom?.lat;
    const sLng = row.geom?.lon;
    if (typeof sLat !== 'number' || typeof sLng !== 'number') continue;

    const prices: Partial<Record<FuelType, FuelPriceInfo>> = {};
    const assign = (key: FuelType, price?: number | null, updatedAt?: string | null) => {
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
        prices[key] = { price, updatedAt: updatedAt ?? null };
      }
    };

    assign('gazole', row.gazole_prix, row.gazole_maj);
    assign('e10', row.e10_prix, row.e10_maj);
    assign('sp98', row.sp98_prix, row.sp98_maj);
    assign('sp95', row.sp95_prix, row.sp95_maj);
    assign('e85', row.e85_prix, row.e85_maj);
    assign('gplc', row.gplc_prix, row.gplc_maj);

    if (Object.keys(prices).length === 0) continue;

    let automate24 = row.horaires_automate_24_24 === 'Oui';
    if (!automate24 && typeof row.horaires === 'string' && row.horaires.includes('"@automate-24-24"')) {
      try {
        const parsed = JSON.parse(row.horaires) as { '@automate-24-24'?: string };
        automate24 = parsed['@automate-24-24'] === '1';
      } catch {
        // Ignore malformed schedule JSON
      }
    }

    const id = String(row.id ?? `${sLat}-${sLng}`);
    const brandMeta = brandDirectory.get(id);

    stations.push({
      id,
      brandName: brandMeta?.brandName ?? null,
      brandShortName: brandMeta?.brandShortName ?? null,
      stationName: brandMeta?.stationName ?? null,
      adresse: (row.adresse || '').trim(),
      cp: (row.cp || '').trim(),
      ville: (row.ville || '').trim(),
      lat: sLat,
      lng: sLng,
      distanceKm: haversineKm(lat, lng, sLat, sLng),
      automate24,
      prices,
      unavailable: Array.isArray(row.carburants_indisponibles) ? row.carburants_indisponibles : [],
    });
  }

  return stations;
}

interface RawOpenAgendaRecord {
  uid?: string;
  title_fr?: string | null;
  description_fr?: string | null;
  daterange_fr?: string | null;
  firstdate_begin?: string | null;
  lastdate_begin?: string | null;
  lastdate_end?: string | null;
  timings?: string | null;
  keywords_fr?: string[] | null;
  location_name?: string | null;
  location_address?: string | null;
  location_postalcode?: string | null;
  location_city?: string | null;
  location_description_fr?: string | null;
  location_coordinates?: { lat?: number; lon?: number } | null;
  attendancemode?: string | null;
  canonicalurl?: string | null;
}

function classifyEvent(row: RawOpenAgendaRecord): {
  category: EventCategory;
  categoryLabel: string;
  affluence: AffluenceLevel;
  affluenceHint: string;
} {
  const title = (row.title_fr || '').toLowerCase();
  const venue = (row.location_name || '').toLowerCase();
  const venueDesc = (row.location_description_fr || '').toLowerCase();
  const keywords = (row.keywords_fr || []).join(' ').toLowerCase();
  const text = `${title} ${keywords} ${(row.description_fr || '').toLowerCase()}`;
  const venueText = `${venue} ${venueDesc}`;

  let category: EventCategory = 'culture';
  let categoryLabel = 'Culture & Sortie';

  if (/\b(foot|match|stade|rugby|basket|handball|tennis|tournoi|marathon|course|sport)\b/.test(text)) {
    category = 'sport';
    categoryLabel = 'Sport / Match';
  } else if (/\b(concert|philharmonie|symphonique|dj|rap|rock|jazz|chanson|musique|live|tournée)\b/.test(text)) {
    category = 'concert';
    categoryLabel = 'Concert';
  } else if (/\b(festival)\b/.test(text)) {
    category = 'festival';
    categoryLabel = 'Festival';
  } else if (/\b(salon|foire|congrès|congres|expo|forum|conférence|conference)\b/.test(text)) {
    category = 'salon';
    categoryLabel = 'Salon / Congrès';
  } else if (/\b(spectacle|humour|stand-up|comédie|théâtre|theatre|opéra|opera|cirque|ballet|ciné-concert)\b/.test(text)) {
    category = 'spectacle';
    categoryLabel = 'Spectacle';
  }

  // Check if venue description states an explicit seat capacity
  const capacityMatch = venueDesc.match(/(\d[\d\s]{2,5})\s*(places|personnes|spectateurs|fauteuils)/);
  const parsedCapacity = capacityMatch ? Number(capacityMatch[1].replace(/\s+/g, '')) : null;

  const isMajorVenue =
    /\b(stade|arena|accor|zénith|zenith|olympia|pleyel|parc des expositions|palais des congrès|palais des sports|dome|dôme|velodrome|vélodrome|groupama|bercy|la défense|seine musicale|grand rex|châtelet|opéra|philharmonie|mutuali[té]e|bâtaclan|bataclan)\b/.test(
      venueText
    );

  if (isMajorVenue || (parsedCapacity !== null && parsedCapacity >= 1200)) {
    return {
      category,
      categoryLabel,
      affluence: 'forte',
      affluenceHint:
        parsedCapacity !== null
          ? `Grande salle (~${parsedCapacity.toLocaleString('fr-FR')} places)`
          : 'Grande salle / Lieu majeur — forte demande à la sortie',
    };
  }

  if (
    category === 'concert' ||
    category === 'sport' ||
    category === 'salon' ||
    category === 'festival' ||
    category === 'spectacle' ||
    (parsedCapacity !== null && parsedCapacity >= 250)
  ) {
    return {
      category,
      categoryLabel,
      affluence: 'moyenne',
      affluenceHint:
        parsedCapacity !== null
          ? `Capacité ~${parsedCapacity.toLocaleString('fr-FR')} places`
          : 'Salle / Événement — flux potentiel à la sortie',
    };
  }

  return {
    category,
    categoryLabel,
    affluence: 'locale',
    affluenceHint: 'Événement local',
  };
}

function parseBestUpcomingTiming(
  row: RawOpenAgendaRecord,
  windowStartMs: number,
  windowEndMs: number
): LocalEventTiming | null {
  if (typeof row.timings === 'string' && row.timings.trim().startsWith('[')) {
    try {
      const list = JSON.parse(row.timings) as Array<{ begin?: string; end?: string }>;
      const valid = list
        .filter((t) => typeof t.begin === 'string' && typeof t.end === 'string')
        .map((t) => ({ begin: t.begin!, end: t.end! }))
        .filter((t) => {
          const beginMs = new Date(t.begin).getTime();
          const endMs = new Date(t.end).getTime();
          if (Number.isNaN(beginMs) || Number.isNaN(endMs)) return false;
          // Either starting within [windowStart, windowEnd] OR currently running and ending after now-30m
          return endMs >= windowStartMs && beginMs <= windowEndMs;
        })
        .sort((a, b) => new Date(a.begin).getTime() - new Date(b.begin).getTime());

      if (valid.length > 0) {
        return valid[0];
      }
      return null;
    } catch {
      // Fallback below
    }
  }

  if (row.lastdate_begin && row.lastdate_end) {
    const beginMs = new Date(row.lastdate_begin).getTime();
    const endMs = new Date(row.lastdate_end).getTime();
    if (!Number.isNaN(beginMs) && !Number.isNaN(endMs) && endMs >= windowStartMs && beginMs <= windowEndMs) {
      return { begin: row.lastdate_begin, end: row.lastdate_end };
    }
  }

  return null;
}

export async function fetchNearbyEvents(
  lat: number,
  lng: number,
  radiusKm: number,
  daysAhead: 1 | 7,
  onlyVtcPeaks: boolean
): Promise<LocalEvent[]> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - 30 * 60 * 1000); // keep events ending soon
  const windowEnd =
    daysAhead === 1
      ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
      : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  // If after 22:00 and looking at "Aujourd'hui / Prochaines 24h", extend to 24h ahead so night drivers see tonight & tomorrow
  const effectiveWindowEnd =
    daysAhead === 1 ? new Date(Math.max(windowEnd.getTime(), now.getTime() + 24 * 60 * 60 * 1000)) : windowEnd;

  const recentStartCutoff = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000).toISOString();
  const minEndIso = windowStart.toISOString();

  const clauses = [
    `within_distance(location_coordinates, GEOM'POINT(${lng} ${lat})', ${radiusKm}km)`,
    `lastdate_end >= '${minEndIso}'`,
    `firstdate_begin >= '${recentStartCutoff}'`,
  ];

  if (onlyVtcPeaks) {
    clauses.push(
      `(search(keywords_fr, 'concert') OR search(keywords_fr, 'spectacle') OR search(keywords_fr, 'festival') OR search(keywords_fr, 'sport') OR search(keywords_fr, 'salon') OR search(keywords_fr, 'humour') OR search(keywords_fr, 'theatre') OR search(title_fr, 'concert') OR search(title_fr, 'match') OR search(title_fr, 'salon') OR search(title_fr, 'festival') OR search(title_fr, 'spectacle'))`
    );
  }

  const params = new URLSearchParams({
    where: clauses.join(' AND '),
    order_by: 'lastdate_begin ASC',
    limit: '100',
  });

  const url = `https://public.opendatasoft.com/api/explore/v2.1/catalog/datasets/evenements-publics-openagenda/records?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Flux public des événements momentanément indisponible.');
  }

  const json = (await res.json()) as { results?: RawOpenAgendaRecord[] };
  const rows = json.results ?? [];

  const events: LocalEvent[] = [];
  const seenUids = new Set<string>();

  for (const row of rows) {
    const uid = String(row.uid || '');
    if (!uid || seenUids.has(uid)) continue;

    // Exclude online-only events
    if (row.attendancemode && row.attendancemode.includes('"id": 2')) continue;

    const eLat = row.location_coordinates?.lat;
    const eLng = row.location_coordinates?.lon;
    if (typeof eLat !== 'number' || typeof eLng !== 'number') continue;

    const nextTiming = parseBestUpcomingTiming(row, windowStart.getTime(), effectiveWindowEnd.getTime());
    if (!nextTiming) continue;

    seenUids.add(uid);
    const meta = classifyEvent(row);

    events.push({
      uid,
      title: (row.title_fr || 'Événement').trim(),
      venue: (row.location_name || 'Lieu à préciser').trim(),
      address: (row.location_address || '').trim(),
      city: (row.location_city || '').trim(),
      postalCode: (row.location_postalcode || '').trim(),
      lat: eLat,
      lng: eLng,
      distanceKm: haversineKm(lat, lng, eLat, eLng),
      category: meta.category,
      categoryLabel: meta.categoryLabel,
      affluence: meta.affluence,
      affluenceHint: meta.affluenceHint,
      nextTiming,
      daterangeText: (row.daterange_fr || '').trim(),
      url: row.canonicalurl || null,
    });
  }

  events.sort((a, b) => new Date(a.nextTiming.begin).getTime() - new Date(b.nextTiming.begin).getTime());
  return events;
}
