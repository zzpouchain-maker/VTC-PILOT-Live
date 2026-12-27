import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Crown,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Plane,
  PlayCircle,
  RefreshCw,
  Search,
  Star,
  TrainFront,
  X,
} from 'lucide-react';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { haversineKm } from '../lib/driverRadarApis';
import { formatNumber } from '../lib/format';
import {
  FALLBACK_AIRPORT_HUBS,
  FALLBACK_TRAIN_HUBS,
  FlightBoardResponse,
  StationSearchResult,
  TrainBoardResponse,
  TransitAirportHub,
  TransitLookupResponse,
  TransitPassage,
  TransitTrainHub,
  buildGoogleMapsHubUrl,
  buildWazeHubUrl,
  fetchFlightBoardClient,
  fetchTrainBoardClient,
  fetchTransitHubs,
  lookupTransitNumber,
  searchTransitStations,
} from '../lib/transitRadar';
import { UnlockCountdownBadge } from './FeatureLockCard';

interface TransitRadarSectionProps {
  radarZone?: { lat: number; lng: number; label: string } | null;
}

const FREE_PREVIEW_LIMIT = 4;
const PRO_AIRPORT_FAVORITES_LIMIT = 5;

/** Matches server-side flight number detection (e.g. AF123, DL152, U24041). */
function isFlightNumberQuery(raw: string): boolean {
  const trimmed = raw.trim().toUpperCase();
  return /^[A-Z0-9]{2}\s*\d{1,4}[A-Z]?$/.test(trimmed) && /[A-Z]/.test(trimmed.slice(0, 2));
}

export const TransitRadarSection: React.FC<TransitRadarSectionProps> = ({ radarZone }) => {
  const { settings, updateSettings } = useDriverSettings();
  const { isFeatureUnlocked, openPaywall, isPremium } = useEntitlements();

  const radarUnlocked = isFeatureUnlocked('transit_radar'); // Trains: PRO (or 24h video / PREMIUM)
  const airportsUnlocked = isFeatureUnlocked('airport_radar'); // Airports: paid PRO (5 favs) or PREMIUM (unlimited)
  const alertsUnlocked = isFeatureUnlocked('transit_alerts'); // PREMIUM (or 24h video)

  // Always start on SNCF trains (free & unlimited) so AeroDataBox is only called
  // when the driver explicitly switches to the Aéroports view.
  const [mode, setMode] = useState<'train' | 'airport'>('train');
  const [direction, setDirection] = useState<'arrival' | 'departure'>('arrival');
  const [onlyHighValue, setOnlyHighValue] = useState<boolean>(false);

  const [trainHubs, setTrainHubs] = useState<TransitTrainHub[]>(FALLBACK_TRAIN_HUBS);
  const [airportHubs, setAirportHubs] = useState<TransitAirportHub[]>(FALLBACK_AIRPORT_HUBS);
  const [flightsConfigured, setFlightsConfigured] = useState<boolean>(false);

  const [selectedTrain, setSelectedTrain] = useState<{
    uic: string;
    name: string;
    lat?: number | null;
    lng?: number | null;
  }>(() => {
    if (settings.favoriteTransitHub?.type === 'train') {
      return {
        uic: settings.favoriteTransitHub.code,
        name: settings.favoriteTransitHub.name,
        lat: settings.favoriteTransitHub.lat ?? null,
        lng: settings.favoriteTransitHub.lng ?? null,
      };
    }
    return {
      uic: FALLBACK_TRAIN_HUBS[0].uic,
      name: FALLBACK_TRAIN_HUBS[0].name,
      lat: FALLBACK_TRAIN_HUBS[0].lat,
      lng: FALLBACK_TRAIN_HUBS[0].lng,
    };
  });

  const [selectedAirport, setSelectedAirport] = useState<TransitAirportHub>(() => {
    if (settings.favoriteTransitHub?.type === 'airport') {
      const match = FALLBACK_AIRPORT_HUBS.find(
        (a) => a.iata === settings.favoriteTransitHub?.code
      );
      if (match) return match;
    }
    return FALLBACK_AIRPORT_HUBS[0];
  });

  // Search SNCF stations (PRO feature)
  const [stationQuery, setStationQuery] = useState('');
  const [stationResults, setStationResults] = useState<StationSearchResult[]>([]);
  const [searchingStations, setSearchingStations] = useState(false);

  // Live board state
  const [trainBoard, setTrainBoard] = useState<TrainBoardResponse | null>(null);
  const [flightBoard, setFlightBoard] = useState<FlightBoardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Direct flight / train number lookup state
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<TransitLookupResponse | null>(null);
  const [airportLimitNotice, setAirportLimitNotice] = useState<string | null>(null);

  // Load curated hub list once
  useEffect(() => {
    let active = true;
    fetchTransitHubs()
      .then((data) => {
        if (!active) return;
        if (data.trains.length > 0) setTrainHubs(data.trains);
        if (data.airports.length > 0) setAirportHubs(data.airports);
        setFlightsConfigured(Boolean(data.flightsConfigured));
        if (settings.favoriteTransitHub?.type === 'airport') {
          const found = data.airports.find((a) => a.iata === settings.favoriteTransitHub?.code);
          if (found) setSelectedAirport(found);
        }
      })
      .catch(() => {
        // Fallback hubs already set
      });
    return () => {
      active = false;
    };
  }, [settings.favoriteTransitHub]);

  const favoriteList = useMemo(
    () => settings.transitFavoriteHubs || [],
    [settings.transitFavoriteHubs]
  );
  const hiddenSet = useMemo(
    () => new Set(settings.hiddenTransitHubCodes || []),
    [settings.hiddenTransitHubCodes]
  );

  // Build visible preset chips: saved favorites FIRST, then non-hidden default hubs sorted by distance
  const visibleTrainChips = useMemo(() => {
    const favTrains = favoriteList
      .filter((f) => f.type === 'train')
      .map((f) => ({
        uic: f.code,
        name: f.name,
        lat: f.lat ?? null,
        lng: f.lng ?? null,
        isFavorite: true,
        isCustom: !trainHubs.some((h) => h.uic === f.code),
      }));
    const favCodes = new Set(favTrains.map((f) => f.uic));

    const defaults = trainHubs
      .filter((h) => !favCodes.has(h.uic) && !hiddenSet.has(`train:${h.uic}`))
      .map((h) => ({
        uic: h.uic,
        name: h.name,
        lat: h.lat as number | null,
        lng: h.lng as number | null,
        isFavorite: settings.favoriteTransitHub?.type === 'train' && settings.favoriteTransitHub.code === h.uic,
        isCustom: false,
      }));

    if (radarZone) {
      defaults.sort(
        (a, b) =>
          haversineKm(radarZone.lat, radarZone.lng, a.lat ?? 0, a.lng ?? 0) -
          haversineKm(radarZone.lat, radarZone.lng, b.lat ?? 0, b.lng ?? 0)
      );
    }

    const merged = [...favTrains, ...defaults];
    return radarUnlocked ? merged : merged.slice(0, 6);
  }, [favoriteList, hiddenSet, trainHubs, radarZone, radarUnlocked, settings.favoriteTransitHub]);

  const visibleAirportChips = useMemo(() => {
    const favAirports = favoriteList
      .filter((f) => f.type === 'airport')
      .map((f) => {
        const match = airportHubs.find((a) => a.iata === f.code);
        return (
          match || {
            id: f.code.toLowerCase(),
            iata: f.code,
            icao: f.code,
            name: f.name,
            city: f.city || f.name,
            lat: f.lat ?? 48.8566,
            lng: f.lng ?? 2.3522,
            officialUrl: `https://www.google.com/search?q=arrivees+vols+${f.code}`,
          }
        );
      })
      .map((hub) => ({ hub, isFavorite: true }));
    const favCodes = new Set(favAirports.map((f) => f.hub.iata));

    const defaults = airportHubs
      .filter((h) => !favCodes.has(h.iata) && !hiddenSet.has(`airport:${h.iata}`))
      .map((hub) => ({
        hub,
        isFavorite:
          settings.favoriteTransitHub?.type === 'airport' &&
          settings.favoriteTransitHub.code === hub.iata,
      }));

    if (radarZone) {
      defaults.sort(
        (a, b) =>
          haversineKm(radarZone.lat, radarZone.lng, a.hub.lat, a.hub.lng) -
          haversineKm(radarZone.lat, radarZone.lng, b.hub.lat, b.hub.lng)
      );
    }

    const merged = [...favAirports, ...defaults];
    return radarUnlocked ? merged : merged.slice(0, 5);
  }, [favoriteList, hiddenSet, airportHubs, radarZone, radarUnlocked, settings.favoriteTransitHub]);

  const hiddenCountForCurrentMode = useMemo(
    () =>
      (settings.hiddenTransitHubCodes || []).filter((k) => k.startsWith(`${mode}:`)).length,
    [settings.hiddenTransitHubCodes, mode]
  );

  const airportModeLocked = mode === 'airport' && !airportsUnlocked;

  const activeBoardLoader = useCallback(async () => {
    if (mode === 'airport' && !airportsUnlocked) {
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (mode === 'train') {
        const board = await fetchTrainBoardClient(selectedTrain.uic);
        setTrainBoard(board);
      } else {
        const board = await fetchFlightBoardClient(selectedAirport.iata);
        setFlightBoard(board);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement du flux en direct.');
    } finally {
      setLoading(false);
    }
  }, [mode, airportsUnlocked, selectedTrain.uic, selectedAirport.iata]);

  useEffect(() => {
    void activeBoardLoader();
  }, [activeBoardLoader]);

  // Auto-refresh every 3 min for PREMIUM on SNCF trains only (free & unlimited open data).
  // Airports use a 15-min shared server cache with manual refresh to protect the API quota.
  useEffect(() => {
    if (!alertsUnlocked || mode !== 'train') return;
    const interval = window.setInterval(() => {
      void activeBoardLoader();
    }, 3 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [alertsUnlocked, mode, activeBoardLoader]);

  // Debounced station search (PRO)
  useEffect(() => {
    if (!radarUnlocked || mode !== 'train') return;
    const q = stationQuery.trim();
    if (q.length < 2) {
      setStationResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingStations(true);
      try {
        const results = await searchTransitStations(q);
        setStationResults(results);
      } finally {
        setSearchingStations(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [stationQuery, radarUnlocked, mode]);

  const currentHubCode = mode === 'train' ? selectedTrain.uic : selectedAirport.iata;

  const airportFavoriteCodes = useMemo(() => {
    const codes = new Set(
      favoriteList.filter((f) => f.type === 'airport').map((f) => f.code)
    );
    if (settings.favoriteTransitHub?.type === 'airport') {
      codes.add(settings.favoriteTransitHub.code);
    }
    return codes;
  }, [favoriteList, settings.favoriteTransitHub]);

  const airportLimitActive = airportsUnlocked && !isPremium;
  const airportFavLimitReached =
    airportLimitActive && airportFavoriteCodes.size >= PRO_AIRPORT_FAVORITES_LIMIT;

  const isCurrentFavorite = useMemo(() => {
    const inList = favoriteList.some((f) => f.type === mode && f.code === currentHubCode);
    const isSingleFav =
      settings.favoriteTransitHub?.type === mode &&
      settings.favoriteTransitHub.code === currentHubCode;
    return inList || isSingleFav;
  }, [favoriteList, mode, currentHubCode, settings.favoriteTransitHub]);

  const handleSetFavorite = () => {
    const hubEntry =
      mode === 'train'
        ? {
            type: 'train' as const,
            code: selectedTrain.uic,
            name: selectedTrain.name,
            lat: selectedTrain.lat ?? undefined,
            lng: selectedTrain.lng ?? undefined,
          }
        : {
            type: 'airport' as const,
            code: selectedAirport.iata,
            name: selectedAirport.name,
            city: selectedAirport.city,
            lat: selectedAirport.lat,
            lng: selectedAirport.lng,
          };

    if (!radarUnlocked) {
      // Free tier: single favorite slot
      updateSettings({
        favoriteTransitHub: hubEntry,
        transitFavoriteHubs: [hubEntry],
        hiddenTransitHubCodes: (settings.hiddenTransitHubCodes || []).filter(
          (k) => k !== `${mode}:${hubEntry.code}`
        ),
      });
      return;
    }

    if (isCurrentFavorite) {
      const nextFavs = favoriteList.filter(
        (f) => !(f.type === mode && f.code === hubEntry.code)
      );
      const nextSingle =
        settings.favoriteTransitHub?.type === mode &&
        settings.favoriteTransitHub.code === hubEntry.code
          ? nextFavs[0] || null
          : settings.favoriteTransitHub || null;
      updateSettings({
        favoriteTransitHub: nextSingle,
        transitFavoriteHubs: nextFavs,
      });
      if (mode === 'airport') setAirportLimitNotice(null);
    } else {
      if (
        mode === 'airport' &&
        airportLimitActive &&
        !airportFavoriteCodes.has(hubEntry.code) &&
        airportFavoriteCodes.size >= PRO_AIRPORT_FAVORITES_LIMIT
      ) {
        setAirportLimitNotice(
          `Limite PRO atteinte (${PRO_AIRPORT_FAVORITES_LIMIT} aéroports favoris). Retirez un favori (×) ou passez en PREMIUM pour l’illimité.`
        );
        return;
      }
      setAirportLimitNotice(null);
      const nextFavs = [
        hubEntry,
        ...favoriteList.filter((f) => !(f.type === mode && f.code === hubEntry.code)),
      ];
      updateSettings({
        favoriteTransitHub: hubEntry,
        transitFavoriteHubs: nextFavs,
        hiddenTransitHubCodes: (settings.hiddenTransitHubCodes || []).filter(
          (k) => k !== `${mode}:${hubEntry.code}`
        ),
      });
    }
  };

  const handleRemoveChip = (type: 'train' | 'airport', code: string) => {
    if (type === 'airport') setAirportLimitNotice(null);
    const key = `${type}:${code}`;
    const nextFavs = favoriteList.filter((f) => !(f.type === type && f.code === code));
    const isDefaultHub =
      type === 'train'
        ? trainHubs.some((h) => h.uic === code)
        : airportHubs.some((h) => h.iata === code);

    const nextHidden = isDefaultHub
      ? Array.from(new Set([...(settings.hiddenTransitHubCodes || []), key]))
      : settings.hiddenTransitHubCodes || [];

    const nextSingle =
      settings.favoriteTransitHub?.type === type && settings.favoriteTransitHub.code === code
        ? nextFavs[0] || null
        : settings.favoriteTransitHub || null;

    updateSettings({
      favoriteTransitHub: nextSingle,
      transitFavoriteHubs: nextFavs,
      hiddenTransitHubCodes: nextHidden,
    });

    // If user removed the currently selected chip, switch cleanly to the first remaining visible chip
    if (type === 'train' && mode === 'train' && selectedTrain.uic === code) {
      const fallback = visibleTrainChips.find((c) => c.uic !== code);
      if (fallback) {
        setSelectedTrain({ uic: fallback.uic, name: fallback.name, lat: fallback.lat, lng: fallback.lng });
      }
    } else if (type === 'airport' && mode === 'airport' && selectedAirport.iata === code) {
      const fallback = visibleAirportChips.find((c) => c.hub.iata !== code);
      if (fallback) {
        setSelectedAirport(fallback.hub);
      }
    }
  };

  const handleRestoreHiddenPresets = () => {
    updateSettings({
      hiddenTransitHubCodes: (settings.hiddenTransitHubCodes || []).filter(
        (k) => !k.startsWith(`${mode}:`)
      ),
    });
  };

  const handleSwitchMode = (nextMode: 'train' | 'airport') => {
    setMode(nextMode);
    setError(null);
  };

  const handleSelectTrainHub = (hub: { uic: string; name: string; lat?: number | null; lng?: number | null }) => {
    if (!radarUnlocked && settings.favoriteTransitHub && (settings.favoriteTransitHub.type !== 'train' || settings.favoriteTransitHub.code !== hub.uic)) {
      openPaywall('transit_radar');
      return;
    }
    setSelectedTrain(hub);
    setStationQuery('');
    setStationResults([]);
  };

  const handleSelectAirportHub = (hub: TransitAirportHub) => {
    if (!airportsUnlocked) {
      openPaywall('airport_radar');
      return;
    }
    if (
      airportLimitActive &&
      airportFavLimitReached &&
      !airportFavoriteCodes.has(hub.iata)
    ) {
      setAirportLimitNotice(
        `Limite PRO atteinte (${PRO_AIRPORT_FAVORITES_LIMIT} aéroports favoris). Retirez un favori (×) ou passez en PREMIUM pour l’illimité.`
      );
      return;
    }
    setAirportLimitNotice(null);
    setSelectedAirport(hub);
  };

  const activeName = mode === 'train' ? selectedTrain.name : `${selectedAirport.name} (${selectedAirport.iata})`;
  const activeLat = mode === 'train' ? selectedTrain.lat : selectedAirport.lat;
  const activeLng = mode === 'train' ? selectedTrain.lng : selectedAirport.lng;
  const wazeUrl = buildWazeHubUrl(activeLat, activeLng, activeName);
  const gmapsUrl = buildGoogleMapsHubUrl(activeLat, activeLng, activeName);

  const rawPassages: TransitPassage[] = useMemo(() => {
    if (mode === 'train') {
      if (!trainBoard) return [];
      const list = direction === 'arrival' ? trainBoard.arrivals : trainBoard.departures;
      return list.filter((item) => item.status !== 'passed');
    }
    return (flightBoard?.arrivals || []).filter((item) => item.status !== 'passed');
  }, [mode, direction, trainBoard, flightBoard]);

  const filteredPassages = useMemo(() => {
    let list = rawPassages;
    if (alertsUnlocked && onlyHighValue && mode === 'train') {
      list = list.filter((item) => item.isHighValue);
    }
    return radarUnlocked ? list : list.slice(0, FREE_PREVIEW_LIMIT);
  }, [rawPassages, alertsUnlocked, onlyHighValue, mode, radarUnlocked]);

  const hiddenCount = !radarUnlocked ? Math.max(0, rawPassages.length - FREE_PREVIEW_LIMIT) : 0;

  const activePeaks = mode === 'train' ? trainBoard?.peaks || [] : flightBoard?.peaks || [];
  const activeAlerts = mode === 'train' ? trainBoard?.alerts : flightBoard?.alerts;
  const activeUpdatedAt = mode === 'train' ? trainBoard?.updatedAtIso : flightBoard?.updatedAtIso;
  const isCached = mode === 'train' ? Boolean(trainBoard?.cached) : Boolean(flightBoard?.cached);

  const maxPeakCount = Math.max(1, ...activePeaks.map((p) => p.totalCount));

  const handleDirectLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = lookupQuery.trim();
    if (q.length < 2) {
      setLookupError('Saisissez un numéro de vol (ex. AF123) ou de train (ex. 6250).');
      return;
    }
    if (isFlightNumberQuery(q) && !airportsUnlocked) {
      setLookupError(null);
      openPaywall('airport_radar');
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      const res = await lookupTransitNumber(
        q,
        mode === 'train' ? selectedTrain.uic : undefined
      );
      setLookupResult(res);
    } catch (err) {
      setLookupResult(null);
      setLookupError(err instanceof Error ? err.message : 'Erreur lors de la recherche.');
    } finally {
      setLookupLoading(false);
    }
  };

  const clearDirectLookup = () => {
    setLookupQuery('');
    setLookupError(null);
    setLookupResult(null);
  };

  return (
    <div className="space-y-4">
      {/* Direct lookup by flight or train number */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-3">
        <form onSubmit={handleDirectLookup} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-500" />
            <input
              type="text"
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value)}
              placeholder="Recherche directe : n° de vol (ex. AF123, DL152) ou de train (ex. 6250)"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-9 pr-9 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {(lookupQuery || lookupResult) && (
              <button
                type="button"
                onClick={clearDirectLookup}
                aria-label="Effacer la recherche"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={lookupLoading}
            className="min-h-[44px] shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
          >
            {lookupLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            <span>Rechercher</span>
          </button>
        </form>

        {lookupError && (
          <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{lookupError}</p>
        )}

        {lookupResult && (
          <div className="space-y-2.5 pt-1">
            {lookupResult.matches.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 px-3.5 py-3 text-xs text-slate-600 dark:text-slate-300">
                {lookupResult.message || `Aucun résultat pour ${lookupResult.query}.`}
              </div>
            ) : (
              lookupResult.matches.slice(0, 6).map((m, idx) => {
                const isDelayed = m.status === 'delayed';
                const isCancelled = m.status === 'cancelled';
                const isPassed = m.status === 'passed';
                const wUrl = buildWazeHubUrl(m.hubLat, m.hubLng, m.hubName);
                const gUrl = buildGoogleMapsHubUrl(m.hubLat, m.hubLng, m.hubName);

                return (
                  <article
                    key={`${m.type}-${m.number}-${m.hubCode}-${m.scheduledTime}-${idx}`}
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 dark:bg-slate-900/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 font-mono-nums">
                          {m.type === 'flight' ? (
                            <Plane className="h-3.5 w-3.5" />
                          ) : (
                            <TrainFront className="h-3.5 w-3.5" />
                          )}
                          {m.number}
                        </span>
                        <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                          {m.label}
                        </span>
                        {isCancelled ? (
                          <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            Annulé
                          </span>
                        ) : isPassed ? (
                          <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            {m.type === 'flight' ? 'Atterri' : 'Passé'}
                          </span>
                        ) : isDelayed ? (
                          <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 font-mono-nums">
                            +{m.delayMinutes} min
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            À l’heure
                          </span>
                        )}
                      </div>

                      <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {m.origin} <span className="text-slate-400 font-normal">→</span> {m.destination}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                        <span className="font-mono-nums font-bold text-slate-900 dark:text-white">
                          {m.direction === 'arrival' ? 'Arrivée' : 'Départ'} :{' '}
                          {isDelayed ? m.estimatedTime : m.scheduledTime}
                          {isDelayed && (
                            <span className="ml-1 line-through font-normal text-slate-400">
                              {m.scheduledTime}
                            </span>
                          )}
                        </span>
                        <span>{m.hubName}</span>
                        {m.terminalOrTrack && (
                          <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                            {m.terminalOrTrack}
                          </span>
                        )}
                        {m.baggageBelt && (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            Tapis bagages {m.baggageBelt}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={wUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        <span>Waze</span>
                      </a>
                      <a
                        href={gUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <span>Maps</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </article>
                );
              })
            )}
            {lookupResult.detectedType === 'flight' && lookupResult.matches.length > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 text-right">
                Données vols :{' '}
                <a
                  href="https://aerodatabox.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-slate-400/60 hover:text-emerald-500"
                >
                  AeroDataBox
                </a>{' '}
                · cache partagé 10 min
              </p>
            )}
          </div>
        )}
      </section>

      {/* Mode selector + Hub controls */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70 p-1 gap-1">
            <button
              type="button"
              onClick={() => handleSwitchMode('train')}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'train'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <TrainFront className="h-4 w-4" />
              <span>Gares SNCF</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('airport')}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'airport'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Plane className="h-4 w-4" />
              <span>Aéroports</span>
              {!airportsUnlocked ? (
                <Lock className="h-3.5 w-3.5 opacity-80" />
              ) : (
                !flightsConfigured && (
                  <span className="ml-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-300">
                    Liens
                  </span>
                )
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {mode === 'airport' ? (
              airportsUnlocked ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 font-mono-nums">
                  {isPremium
                    ? 'PREMIUM · Illimité'
                    : `PRO · ${airportFavoriteCodes.size}/${PRO_AIRPORT_FAVORITES_LIMIT} favoris`}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  <Lock className="h-3 w-3" />
                  Abonnés PRO / PREMIUM
                </span>
              )
            ) : radarUnlocked ? (
              <UnlockCountdownBadge feature="transit_radar" />
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Aperçu gratuit · 1 favori
              </span>
            )}
            {!airportModeLocked && (
              <button
                type="button"
                onClick={() => void activeBoardLoader()}
                disabled={loading}
                aria-label="Actualiser le radar"
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {/* Station search bar (PRO) */}
        {mode === 'train' && radarUnlocked && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={stationQuery}
              onChange={(e) => setStationQuery(e.target.value)}
              placeholder="Rechercher n'importe quelle gare SNCF en France…"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-9 pr-9 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {searchingStations && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-emerald-500" />
            )}
            {stationResults.length > 0 && (
              <ul className="absolute z-20 mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {stationResults.map((st) => (
                  <li key={st.uic}>
                    <button
                      type="button"
                      onClick={() => handleSelectTrainHub(st)}
                      className="w-full px-3.5 py-2.5 text-left text-xs sm:text-sm text-slate-800 dark:text-slate-100 hover:bg-emerald-500/10 flex items-center justify-between gap-2"
                    >
                      <span className="truncate font-medium">{st.name}</span>
                      <span className="shrink-0 font-mono-nums text-[10px] text-slate-400">
                        {st.segment ? `Cat. ${st.segment}` : st.uic}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Quick hub selector chips (favorites first, removable) */}
        {!airportModeLocked && (
        <>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {mode === 'train'
              ? visibleTrainChips.map((hub) => {
                  const isSelected = hub.uic === selectedTrain.uic;
                  const lockedOther =
                    !radarUnlocked &&
                    Boolean(settings.favoriteTransitHub) &&
                    (settings.favoriteTransitHub?.type !== 'train' ||
                      settings.favoriteTransitHub?.code !== hub.uic);
                  const distKm =
                    radarZone && typeof hub.lat === 'number' && typeof hub.lng === 'number'
                      ? haversineKm(radarZone.lat, radarZone.lng, hub.lat, hub.lng)
                      : null;
                  const canRemove = radarUnlocked || hub.isFavorite;
                  return (
                    <div
                      key={hub.uic}
                      className={`min-h-[34px] inline-flex items-center rounded-lg border transition-colors ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : lockedOther
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500'
                            : 'border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectTrainHub(hub)}
                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 text-xs font-medium min-h-[32px]"
                      >
                        {lockedOther ? (
                          <Lock className="h-3 w-3 shrink-0" />
                        ) : hub.isFavorite ? (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                        ) : null}
                        <span className="truncate max-w-[180px]">{hub.name}</span>
                        {distKm !== null && (
                          <span className="font-mono-nums text-[10px] opacity-70">
                            {formatNumber(distKm, 0)} km
                          </span>
                        )}
                      </button>
                      {canRemove && !lockedOther && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveChip('train', hub.uic);
                          }}
                          title={`Supprimer ${hub.name} des raccourcis`}
                          aria-label={`Supprimer ${hub.name}`}
                          className="pr-2 pl-0.5 py-1 text-slate-400 hover:text-rose-500 transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              : visibleAirportChips.map(({ hub, isFavorite }) => {
                  const isSelected = hub.iata === selectedAirport.iata;
                  const lockedOther =
                    airportLimitActive &&
                    airportFavLimitReached &&
                    !airportFavoriteCodes.has(hub.iata);
                  const distKm = radarZone
                    ? haversineKm(radarZone.lat, radarZone.lng, hub.lat, hub.lng)
                    : null;
                  const canRemove = airportsUnlocked || isFavorite;
                  return (
                    <div
                      key={hub.iata}
                      className={`min-h-[34px] inline-flex items-center rounded-lg border transition-colors ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : lockedOther
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/40 text-slate-400 dark:text-slate-500'
                            : 'border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:border-emerald-500/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectAirportHub(hub)}
                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 text-xs font-medium min-h-[32px]"
                      >
                        {lockedOther ? (
                          <Lock className="h-3 w-3 shrink-0" />
                        ) : isFavorite ? (
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                        ) : null}
                        <span className="font-bold">{hub.iata}</span>
                        <span className="truncate hidden sm:inline">{hub.city}</span>
                        {distKm !== null && (
                          <span className="font-mono-nums text-[10px] opacity-70">
                            {formatNumber(distKm, 0)} km
                          </span>
                        )}
                      </button>
                      {canRemove && !lockedOther && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveChip('airport', hub.iata);
                          }}
                          title={`Supprimer ${hub.name} des raccourcis`}
                          aria-label={`Supprimer ${hub.name}`}
                          className="pr-2 pl-0.5 py-1 text-slate-400 hover:text-rose-500 transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
          </div>

          {airportLimitNotice && mode === 'airport' && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-200">
              <span>{airportLimitNotice}</span>
              <button
                type="button"
                onClick={() => openPaywall('transit_alerts')}
                className="shrink-0 font-bold underline decoration-amber-500/60 hover:text-amber-600 dark:hover:text-amber-100"
              >
                Passer PREMIUM
              </button>
            </div>
          )}

          {hiddenCountForCurrentMode > 0 && radarUnlocked && (
            <button
              type="button"
              onClick={handleRestoreHiddenPresets}
              className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-emerald-500 transition-colors"
            >
              Réafficher les {hiddenCountForCurrentMode}{' '}
              {mode === 'train' ? 'gare' : 'aéroport'}
              {hiddenCountForCurrentMode > 1 ? 's' : ''} masqué
              {hiddenCountForCurrentMode > 1 ? 's' : ''}
            </button>
          )}
        </div>

        {/* Active Hub header + Waze / Maps / Favorite */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <MapPin className="h-4 w-4 text-emerald-500 shrink-0" />
              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {activeName}
              </h2>
              <button
                type="button"
                onClick={handleSetFavorite}
                title={isCurrentFavorite ? 'Favori enregistré' : 'Définir comme hub favori'}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                  isCurrentFavorite
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-amber-500/40'
                }`}
              >
                <Star className={`h-3 w-3 ${isCurrentFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                <span>{isCurrentFavorite ? 'Favori' : 'Mettre en favori'}</span>
              </button>
            </div>
            {activeUpdatedAt && (
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Mis à jour à{' '}
                {new Intl.DateTimeFormat('fr-FR', {
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date(activeUpdatedAt))}
                {mode === 'airport'
                  ? ' · cache partagé 15 min · actualisation manuelle'
                  : `${isCached ? ' · cache partagé 3 min' : ' · direct'}${alertsUnlocked ? ' · actualisation auto 3 min' : ''}`}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={wazeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
            >
              <Navigation className="h-3.5 w-3.5" />
              <span>Waze</span>
            </a>
            <a
              href={gmapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <span>Maps</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
        </>
        )}
      </section>

      {/* Paid-only lock card for Aéroports */}
      {airportModeLocked ? (
        <section className="rounded-2xl border border-amber-500/35 bg-white dark:bg-[#111C33] p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-500/15 text-amber-400">
            <Plane className="h-6 w-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Aéroports &amp; vols en direct réservés aux abonnés
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Consultez les arrivées en temps réel, terminaux, tapis bagages, retards et la recherche directe par numéro de vol avec un abonnement <strong>PRO</strong> ou <strong>PREMIUM</strong>.
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Non inclus dans l’essai vidéo 24 h · Les gares SNCF restent gratuites (1 favori) et déblocables par vidéo 24 h.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => openPaywall('airport_radar')}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-2 text-xs sm:text-sm font-bold text-slate-950 hover:bg-amber-300 transition-colors"
            >
              <Crown className="h-4 w-4" />
              <span>Voir les offres PRO / PREMIUM</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('train')}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <TrainFront className="h-4 w-4" />
              <span>Retour aux gares SNCF</span>
            </button>
          </div>
        </section>
      ) : (
      <>
      {/* PREMIUM Layer: Delay alerts & Peak arrival forecast */}
      {alertsUnlocked ? (
        activeAlerts &&
        (activeAlerts.delayedMajorCount > 0 || activePeaks.length > 0) && (
          <section className="rounded-2xl border border-amber-500/30 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Crown className="h-4 w-4 text-amber-400" />
                <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  Alertes retards &amp; créneaux de pic
                </h3>
                <UnlockCountdownBadge feature="transit_alerts" />
              </div>
              {mode === 'train' && (
                <button
                  type="button"
                  onClick={() => setOnlyHighValue((v) => !v)}
                  className={`min-h-[32px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    onlyHighValue
                      ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {onlyHighValue ? 'Filtre actif : TGV & Intercités' : 'Filtrer TGV / Intercités'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div
                className={`rounded-xl border p-3.5 flex items-start gap-2.5 ${
                  activeAlerts.delayedMajorCount > 0
                    ? 'border-rose-500/35 bg-rose-500/10'
                    : 'border-emerald-500/30 bg-emerald-500/10'
                }`}
              >
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 mt-0.5 ${
                    activeAlerts.delayedMajorCount > 0 ? 'text-rose-500' : 'text-emerald-500'
                  }`}
                />
                <div className="text-xs leading-snug">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {activeAlerts.delayedMajorCount > 0
                      ? `${activeAlerts.delayedMajorCount} arrivée${activeAlerts.delayedMajorCount > 1 ? 's' : ''} retardée${activeAlerts.delayedMajorCount > 1 ? 's' : ''} (≥ 10 min)`
                      : 'Aucun retard majeur signalé'}
                  </p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {activeAlerts.delayedMajorCount > 0
                      ? `Retard max : +${activeAlerts.maxDelayMinutes} min — décalage de demande à anticiper.`
                      : 'Les prochaines arrivées sont globalement à l’heure.'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2.5">
                <BarChart3 className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
                <div className="text-xs leading-snug">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {activeAlerts.peakSlotLabel
                      ? `Pic attendu vers ${activeAlerts.peakSlotLabel}`
                      : 'Pas de pic détecté'}
                  </p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {activeAlerts.peakSlotLabel
                      ? `${activeAlerts.peakSlotCount} arrivée${activeAlerts.peakSlotCount > 1 ? 's' : ''} sur la tranche de 30 min.`
                      : 'Trafic fluide sur les prochaines heures.'}
                  </p>
                </div>
              </div>
            </div>

            {activePeaks.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Affluence par tranche de 30 min (arrivées à venir)
                </p>
                <div
                  className="grid gap-1.5 sm:gap-2 items-end h-24 pt-2"
                  style={{
                    gridTemplateColumns: `repeat(${activePeaks.length}, minmax(0, 1fr))`,
                  }}
                >
                  {activePeaks.map((bucket) => {
                    const heightPct = Math.max(14, (bucket.totalCount / maxPeakCount) * 86);
                    const barColor =
                      bucket.level === 'high'
                        ? 'bg-rose-500'
                        : bucket.level === 'medium'
                          ? 'bg-amber-500'
                          : 'bg-sky-500/75';
                    return (
                      <div
                        key={bucket.startSeconds}
                        className="flex flex-col items-center justify-end h-full min-w-0"
                        title={
                          mode === 'airport'
                            ? `${bucket.slotLabel} : ${bucket.totalCount} vol(s) à l’arrivée`
                            : `${bucket.slotLabel} : ${bucket.totalCount} arrivée(s) dont ${bucket.highValueCount} grande vitesse`
                        }
                      >
                        <span className="font-mono-nums text-[10px] font-bold text-slate-700 dark:text-slate-200 mb-0.5">
                          {bucket.totalCount}
                        </span>
                        <div className="w-full max-w-[38px] flex-1 flex items-end">
                          <div
                            className={`w-full rounded-t-md transition-all ${barColor}`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                        <span className="mt-1 font-mono-nums text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                          {bucket.slotLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )
      ) : (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/5 dark:bg-[#111C33] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Crown className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                Alertes retards, pics d’affluence &amp; filtre TGV
                <span className="ml-2 inline-flex items-center rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                  PREMIUM
                </span>
              </p>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Repérez les tranches de 30 min les plus chargées, les retards ≥ 10 min et activez le rafraîchissement automatique.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openPaywall('transit_alerts')}
            className="shrink-0 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 transition-colors"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            <span>Débloquer</span>
          </button>
        </section>
      )}

      {/* Error banner */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Airport unconfigured honest state */}
      {mode === 'airport' && !loading && flightBoard && !flightBoard.configured ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-cyan-500/15 flex items-center justify-center shrink-0">
              <Plane className="h-5 w-5 text-cyan-500" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Tableau des vols — {selectedAirport.name} ({selectedAirport.iata})
              </h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Les arrivées de trains SNCF sont 100 % en direct sans configuration. Pour afficher aussi les vols en direct directement ici, il suffit d’ajouter une clé API serveur (<strong>AERODATABOX_RAPIDAPI_KEY</strong> ou <strong>AVIATIONSTACK_API_KEY</strong>) dans les secrets — zéro donnée simulée n’est affichée.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={flightBoard.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-500 transition-colors"
            >
              <span>Voir les arrivées officielles ({selectedAirport.iata})</span>
              <ExternalLink className="h-4 w-4" />
            </a>
            <a
              href={wazeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Navigation className="h-4 w-4" />
              <span>Y aller avec Waze</span>
            </a>
          </div>
        </section>
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-10 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-500" />
          <span>Chargement du tableau en direct…</span>
        </div>
      ) : (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              {mode === 'train' && radarUnlocked ? (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setDirection('arrival')}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      direction === 'arrival'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Arrivées ({trainBoard?.arrivals.filter((p) => p.status !== 'passed').length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirection('departure')}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      direction === 'departure'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Départs ({trainBoard?.departures.filter((p) => p.status !== 'passed').length || 0})
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                  <Clock className="h-4 w-4 text-emerald-500" />
                  <span>
                    Prochaines arrivées ({rawPassages.length})
                  </span>
                </div>
              )}
            </div>

            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {mode === 'train' ? (
                'Source : SNCF SIRI Lite (ODbL)'
              ) : flightBoard?.provider?.toLowerCase() === 'aerodatabox' ? (
                <>
                  Données vols :{' '}
                  <a
                    href="https://aerodatabox.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-slate-400/60 hover:text-emerald-500"
                  >
                    AeroDataBox
                  </a>
                </>
              ) : flightBoard?.provider ? (
                `Données vols : ${flightBoard.provider}`
              ) : (
                ''
              )}
            </span>
          </div>

          {filteredPassages.length === 0 ? (
            <div className="p-8 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Aucune {direction === 'arrival' ? 'arrivée' : 'départ'} prévue dans la fenêtre immédiate
              {onlyHighValue && alertsUnlocked ? ' pour le filtre TGV / Intercités.' : '.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pl-4 pr-2">Horaire</th>
                    <th className="py-2.5 px-2">{mode === 'train' ? 'Train' : 'Vol'}</th>
                    <th className="py-2.5 px-2">
                      {direction === 'arrival' ? 'Provenance' : 'Destination'}
                    </th>
                    {radarUnlocked && (
                      <th className="py-2.5 px-2 text-center">
                        {mode === 'train' ? 'Voie' : 'Term.'}
                      </th>
                    )}
                    <th className="py-2.5 pl-2 pr-4 text-right">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {filteredPassages.map((item) => {
                    const isDelayed = item.status === 'delayed';
                    const isCancelled = item.status === 'cancelled';
                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/35 transition-colors"
                      >
                        <td className="py-2.5 pl-4 pr-2 font-mono-nums whitespace-nowrap">
                          <span className="font-bold text-slate-900 dark:text-white text-sm">
                            {isDelayed ? item.estimatedTime : item.scheduledTime}
                          </span>
                          {isDelayed && (
                            <span className="ml-1.5 line-through text-[11px] text-slate-400">
                              {item.scheduledTime}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          {mode === 'airport' ? (
                            <div className="flex flex-col">
                              <span className="font-mono-nums text-xs font-bold text-slate-900 dark:text-white">
                                {item.number || 'Vol'}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 max-w-[130px] truncate">
                                {item.productLabel}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  item.isHighValue
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {item.productLabel.split(' ')[0]}
                              </span>
                              {radarUnlocked && item.number && (
                                <span className="font-mono-nums text-[11px] text-slate-500 dark:text-slate-400">
                                  {item.number}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-slate-800 dark:text-slate-100 font-medium max-w-[200px] truncate">
                          {direction === 'arrival' ? item.origin : item.destination}
                        </td>
                        {radarUnlocked && (
                          <td className="py-2.5 px-2 text-center font-mono-nums font-semibold text-slate-700 dark:text-slate-200">
                            {item.platform || '—'}
                          </td>
                        )}
                        <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                          {isCancelled ? (
                            <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                              Supprimé
                            </span>
                          ) : isDelayed ? (
                            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 font-mono-nums">
                              +{item.delayMinutes} min
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              À l’heure
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* FREE tier upgrade footer */}
          {!radarUnlocked && (
            <div className="border-t border-slate-100 dark:border-slate-800 bg-cyan-500/5 px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-cyan-500 shrink-0" />
                  <span>
                    {hiddenCount > 0
                      ? `+ ${hiddenCount} autre${hiddenCount > 1 ? 's' : ''} arrivée${hiddenCount > 1 ? 's' : ''} masquée${hiddenCount > 1 ? 's' : ''} — passez en PRO`
                      : 'Débloquez toutes les gares, voies & départs avec PRO'}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  Accès gratuit limité à 1 favori et 4 arrivées. Déblocable 24 h par vidéo ou illimité en PRO.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openPaywall('transit_radar')}
                className="shrink-0 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                <span>Débloquer PRO</span>
              </button>
            </div>
          )}
        </section>
      )}
      </>
      )}
    </div>
  );
};
