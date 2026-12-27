import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Clock,
  Compass,
  ExternalLink,
  Fuel,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrainFront,
  Users,
} from 'lucide-react';
import { CityAutocompleteInput } from '../components/CityAutocompleteInput';
import { FeatureLockCard, UnlockCountdownBadge } from '../components/FeatureLockCard';
import { FuelBrandBadge } from '../components/FuelBrandBadge';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { TransitRadarSection } from '../components/TransitRadarSection';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatDateTimeFr, formatNumber } from '../lib/format';
import {
  CitySuggestion,
  FUEL_LABELS,
  FuelStation,
  FuelType,
  LocalEvent,
  fetchNearbyEvents,
  fetchNearbyFuelStations,
  geocodeFrenchLocation,
  haversineKm,
} from '../lib/driverRadarApis';

export type GpsSubTab = 'gps' | 'stations' | 'transit' | 'events';
type StationSortMode = 'price' | 'distance';

interface GpsPageProps {
  initialSubTab?: GpsSubTab;
  subTabRequestKey?: number;
}

interface RadarZone {
  lat: number;
  lng: number;
  label: string;
  source: 'gps' | 'city';
}

function formatEventDayAndTimes(beginIso: string, endIso: string): {
  dayLabel: string;
  startTime: string;
  endTime: string;
  isOngoing: boolean;
} {
  const begin = new Date(beginIso);
  const end = new Date(endIso);
  const now = new Date();

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  let dayLabel = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(begin);

  if (sameDay(begin, now)) dayLabel = "Aujourd'hui";
  else if (sameDay(begin, tomorrow)) dayLabel = 'Demain';

  const timeFmt = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const isOngoing = now.getTime() >= begin.getTime() && now.getTime() <= end.getTime();

  return {
    dayLabel,
    startTime: timeFmt.format(begin),
    endTime: timeFmt.format(end),
    isOngoing,
  };
}

export const GpsPage: React.FC<GpsPageProps> = ({ initialSubTab = 'gps', subTabRequestKey = 0 }) => {
  const { settings, updateSettings } = useDriverSettings();
  const { isFeatureUnlocked } = useEntitlements();
  const eventsUnlocked = isFeatureUnlocked('events_radar');

  const [subTab, setSubTab] = useState<GpsSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab, subTabRequestKey]);

  // Live GPS telemetry state
  const [tracking, setTracking] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number; speedKmh: number } | null>(null);
  const [distanceKm, setDistanceKm] = useState(0);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const prevCoordsRef = useRef<{ lat: number; lng: number } | null>(null);

  // Shared Radar location (GPS or manual city search)
  const [radarZone, setRadarZone] = useState<RadarZone | null>(null);
  const [cityQuery, setCityQuery] = useState(settings.villeFinService || 'Paris');
  const [geocoding, setGeocoding] = useState(false);
  const [locatingOnce, setLocatingOnce] = useState(false);

  // Fuel stations state
  const [fuelType, setFuelType] = useState<FuelType>('gazole');
  const [stationRadiusKm, setStationRadiusKm] = useState<number>(10);
  const [stationSort, setStationSort] = useState<StationSortMode>('price');
  const [stations, setStations] = useState<FuelStation[]>([]);
  const [stationsLoading, setStationsLoading] = useState(false);
  const [stationsError, setStationsError] = useState<string | null>(null);
  const [appliedStationId, setAppliedStationId] = useState<string | null>(null);

  // Events state
  const [eventRadiusKm, setEventRadiusKm] = useState<number>(20);
  const [eventDaysAhead, setEventDaysAhead] = useState<1 | 7>(1);
  const [onlyVtcPeaks, setOnlyVtcPeaks] = useState<boolean>(true);
  const [events, setEvents] = useState<LocalEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const startTracking = () => {
    setGpsError(null);
    if (!('geolocation' in navigator)) {
      setGpsError('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    setTracking(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, speed } = pos.coords;
        const speedKmh = speed !== null && speed >= 0 ? speed * 3.6 : 0;
        if (prevCoordsRef.current) {
          const delta = haversineKm(
            prevCoordsRef.current.lat,
            prevCoordsRef.current.lng,
            latitude,
            longitude
          );
          if (delta > 0.01 && delta < 5) {
            setDistanceKm((d) => d + delta);
          }
        }
        prevCoordsRef.current = { lat: latitude, lng: longitude };
        setCoords({ lat: latitude, lng: longitude, speedKmh });
        setRadarZone({
          lat: latitude,
          lng: longitude,
          label: 'Position GPS en direct',
          source: 'gps',
        });
      },
      (err) => {
        setGpsError(
          err.code === 1
            ? 'Autorisez l’accès à votre position dans Chrome pour activer le suivi GPS.'
            : 'Signal GPS indisponible.'
        );
        setTracking(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  };

  const stopTracking = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTracking(false);
  };

  const locateOnceForRadar = () => {
    setGpsError(null);
    if (!('geolocation' in navigator)) {
      setGpsError('La géolocalisation n’est pas disponible sur cet appareil.');
      return;
    }
    setLocatingOnce(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, speed } = pos.coords;
        const speedKmh = speed !== null && speed >= 0 ? speed * 3.6 : 0;
        setCoords({ lat: latitude, lng: longitude, speedKmh });
        setRadarZone({
          lat: latitude,
          lng: longitude,
          label: 'Ma position GPS',
          source: 'gps',
        });
        setLocatingOnce(false);
      },
      (err) => {
        setGpsError(
          err.code === 1
            ? 'Autorisez la localisation ou recherchez une ville ci-dessous.'
            : 'Position GPS momentanément indisponible. Utilisez la recherche par ville.'
        );
        setLocatingOnce(false);
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 }
    );
  };

  const handleSelectSuggestion = (item: CitySuggestion) => {
    setCityQuery(item.label);
    setGpsError(null);
    setRadarZone({
      lat: item.lat,
      lng: item.lng,
      label: item.label,
      source: 'city',
    });
  };

  const handleCitySearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = cityQuery.trim();
    if (!q) return;
    setGeocoding(true);
    setGpsError(null);
    try {
      const found = await geocodeFrenchLocation(q);
      if (!found) {
        setGpsError(`Aucun lieu trouvé pour « ${q} ».`);
      } else {
        setRadarZone({
          lat: found.lat,
          lng: found.lng,
          label: found.label,
          source: 'city',
        });
      }
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'Erreur lors de la recherche de zone.');
    } finally {
      setGeocoding(false);
    }
  };

  // Initialize a default zone from driver settings when entering Stations or unlocked Events without active GPS
  useEffect(() => {
    const needsRadar = subTab === 'stations' || (subTab === 'events' && eventsUnlocked);
    if (!needsRadar || radarZone !== null) return;
    if (coords) {
      setRadarZone({
        lat: coords.lat,
        lng: coords.lng,
        label: 'Position GPS en direct',
        source: 'gps',
      });
      return;
    }

    let cancelled = false;
    const fallbackCity = settings.villeFinService?.trim() || 'Paris';
    setCityQuery(fallbackCity);
    setGeocoding(true);
    geocodeFrenchLocation(fallbackCity)
      .then((found) => {
        if (cancelled || !found) return;
        setRadarZone({
          lat: found.lat,
          lng: found.lng,
          label: found.label,
          source: 'city',
        });
      })
      .catch(() => {
        // User can manually retry
      })
      .finally(() => {
        if (!cancelled) setGeocoding(false);
      });

    return () => {
      cancelled = true;
    };
  }, [subTab, eventsUnlocked, radarZone, coords, settings.villeFinService]);

  const loadStations = useCallback(async () => {
    if (!radarZone) return;
    setStationsLoading(true);
    setStationsError(null);
    try {
      const list = await fetchNearbyFuelStations(radarZone.lat, radarZone.lng, stationRadiusKm);
      setStations(list);
    } catch (err) {
      setStationsError(err instanceof Error ? err.message : 'Erreur de chargement des stations.');
    } finally {
      setStationsLoading(false);
    }
  }, [radarZone, stationRadiusKm]);

  const loadEvents = useCallback(async () => {
    if (!radarZone) return;
    setEventsLoading(true);
    setEventsError(null);
    try {
      const list = await fetchNearbyEvents(
        radarZone.lat,
        radarZone.lng,
        eventRadiusKm,
        eventDaysAhead,
        onlyVtcPeaks
      );
      setEvents(list);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Erreur de chargement des événements.');
    } finally {
      setEventsLoading(false);
    }
  }, [radarZone, eventRadiusKm, eventDaysAhead, onlyVtcPeaks]);

  useEffect(() => {
    if (subTab === 'stations' && radarZone) {
      void loadStations();
    }
  }, [subTab, radarZone, loadStations]);

  useEffect(() => {
    if (subTab === 'events' && eventsUnlocked && radarZone) {
      void loadEvents();
    }
  }, [subTab, eventsUnlocked, radarZone, loadEvents]);

  const filteredStations = useMemo(() => {
    const withFuel = stations.filter((s) => Boolean(s.prices[fuelType]));
    return [...withFuel].sort((a, b) => {
      if (stationSort === 'price') {
        const pa = a.prices[fuelType]?.price ?? Infinity;
        const pb = b.prices[fuelType]?.price ?? Infinity;
        if (pa !== pb) return pa - pb;
        return a.distanceKm - b.distanceKm;
      }
      return a.distanceKm - b.distanceKm;
    });
  }, [stations, fuelType, stationSort]);

  const cheapestStationPrice = useMemo(() => {
    if (filteredStations.length === 0) return null;
    return Math.min(...filteredStations.map((s) => s.prices[fuelType]?.price ?? Infinity));
  }, [filteredStations, fuelType]);

  const handleApplyFuelPrice = (stationId: string, price: number) => {
    updateSettings({ prixCarburant: Number(price.toFixed(3)) });
    setAppliedStationId(stationId);
    window.setTimeout(() => {
      setAppliedStationId((current) => (current === stationId ? null : current));
    }, 2500);
  };

  const destination = encodeURIComponent(settings.villeFinService || 'Paris');
  const gmapsReturnUrl = `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`;
  const wazeReturnUrl = `https://waze.com/ul?q=${destination}&navigate=yes`;

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235218_3138ef6b.png"
        imageAlt="Navigation GPS, stations carburant et événements VTC"
        title="GPS, Stations, Gares & Événements"
        subtitle="Télémétrie en direct, carburant, arrivées gares/aéroports et sorties d'événements."
      />

      {/* Segmented sub-navigation */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-1.5">
        <button
          type="button"
          onClick={() => setSubTab('gps')}
          className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
            subTab === 'gps'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          }`}
        >
          <Compass className="h-4 w-4 shrink-0" />
          <span className="truncate">GPS & Retour</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('stations')}
          className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
            subTab === 'stations'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          }`}
        >
          <Fuel className="h-4 w-4 shrink-0" />
          <span className="truncate">Stations</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('transit')}
          className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
            subTab === 'transit'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          }`}
        >
          <TrainFront className="h-4 w-4 shrink-0" />
          <span className="truncate">Gares & Vols</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('events')}
          className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
            subTab === 'events'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
          }`}
        >
          {eventsUnlocked ? (
            <CalendarClock className="h-4 w-4 shrink-0" />
          ) : (
            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          <span className="truncate">Événements</span>
        </button>
      </div>

      {gpsError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600 dark:text-red-300">
          {gpsError}
        </div>
      )}

      {/* TAB 1: GPS & RETOUR */}
      {subTab === 'gps' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Compass className="h-5 w-5 text-cyan-500" />
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Télémétrie GPS
                </h2>
              </div>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {tracking ? 'Suivi actif' : 'En attente'}
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Vitesse actuelle</p>
                <p className="mt-1 font-mono-nums text-3xl font-bold text-slate-900 dark:text-white">
                  {formatNumber(coords?.speedKmh ?? 0, 0)} <span className="text-sm font-normal">km/h</span>
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 p-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">Distance session</p>
                <p className="mt-1 font-mono-nums text-3xl font-bold text-emerald-600 dark:text-emerald-400">
                  {formatNumber(distanceKm, 2)} <span className="text-sm font-normal">km</span>
                </p>
              </div>
            </div>

            {coords && (
              <p className="mt-4 flex items-center gap-2 font-mono-nums text-xs text-slate-500 dark:text-slate-400">
                <MapPin className="h-3.5 w-3.5 text-cyan-500" />
                <span>
                  {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                </span>
              </p>
            )}

            <div className="mt-5 flex items-center gap-3">
              {!tracking ? (
                <button
                  type="button"
                  onClick={startTracking}
                  className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors"
                >
                  <Play className="h-4 w-4" />
                  <span>Démarrer le GPS</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopTracking}
                  className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-400 transition-colors"
                >
                  <Pause className="h-4 w-4" />
                  <span>Mettre en pause</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setDistanceKm(0);
                  prevCoordsRef.current = null;
                }}
                aria-label="Réinitialiser la distance"
                className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
            <div className="flex items-center gap-2">
              <Navigation className="h-5 w-5 text-emerald-500" />
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Cap vers {settings.villeFinService || 'ville de fin de service'}
              </h2>
            </div>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Lancez directement votre navigateur GPS favori pour rentrer vers votre zone de fin de service.
            </p>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <a
                href={wazeReturnUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[50px] flex items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 py-3 text-sm font-semibold text-white hover:bg-cyan-500 transition-colors"
              >
                <span>Ouvrir dans Waze</span>
                <ExternalLink className="h-4 w-4" />
              </a>

              <a
                href={gmapsReturnUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[50px] flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>Google Maps</span>
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          </section>
        </div>
      )}

      {/* SHARED RADAR LOCATION BAR (STATIONS & UNLOCKED EVENTS) */}
      {(subTab === 'stations' || (subTab === 'events' && eventsUnlocked)) && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <MapPin className="h-4 w-4 text-emerald-500 shrink-0" />
              <div className="text-sm">
                <span className="text-slate-500 dark:text-slate-400">Zone analysée : </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {radarZone ? radarZone.label : geocoding ? 'Localisation...' : 'Aucune zone'}
                </span>
                {radarZone?.source === 'city' && (
                  <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                    (recherche manuelle)
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={locateOnceForRadar}
              disabled={locatingOnce}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-60 transition-colors"
            >
              {locatingOnce ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Navigation className="h-4 w-4" />
              )}
              <span>Ma position GPS</span>
            </button>
          </div>

          <form onSubmit={handleCitySearch} className="flex gap-2">
            <CityAutocompleteInput
              value={cityQuery}
              onChange={setCityQuery}
              onSelectCity={handleSelectSuggestion}
              showSearchIcon
              placeholder="Tapez une ville ou CP (ex : M, ME, Melun, 77000)..."
            />
            <button
              type="submit"
              disabled={geocoding || !cityQuery.trim()}
              className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-4 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            >
              {geocoding ? '...' : 'Chercher'}
            </button>
          </form>
        </section>
      )}

      {/* TAB 2: STATIONS CARBURANT */}
      {subTab === 'stations' && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(FUEL_LABELS) as FuelType[]).map((ft) => (
                  <button
                    key={ft}
                    type="button"
                    onClick={() => setFuelType(ft)}
                    className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      fuelType === ft
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {FUEL_LABELS[ft]}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Rayon de recherche"
                  value={stationRadiusKm}
                  onChange={(e) => setStationRadiusKm(Number(e.target.value))}
                  className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value={5}>Rayon 5 km</option>
                  <option value={10}>Rayon 10 km</option>
                  <option value={20}>Rayon 20 km</option>
                </select>

                <select
                  aria-label="Tri des stations"
                  value={stationSort}
                  onChange={(e) => setStationSort(e.target.value as StationSortMode)}
                  className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value="price">Tri : Moins chère</option>
                  <option value="distance">Tri : Plus proche</option>
                </select>

                <button
                  type="button"
                  onClick={() => void loadStations()}
                  disabled={stationsLoading || !radarZone}
                  aria-label="Actualiser les prix carburant"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${stationsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {filteredStations.length} station{filteredStations.length > 1 ? 's' : ''} ({FUEL_LABELS[fuelType]}) — source officielle Prix Carburants France
              </span>
              <span>
                Votre tarif réglé :{' '}
                <strong className="font-mono-nums text-slate-900 dark:text-white">
                  {formatNumber(settings.prixCarburant, 3)} €/L
                </strong>
              </span>
            </div>
          </section>

          {stationsError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600 dark:text-red-300">
              {stationsError}
            </div>
          )}

          {stationsLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-10 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-emerald-500" />
              <span>Recherche des stations et prix en direct...</span>
            </div>
          ) : filteredStations.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Aucune station avec du {FUEL_LABELS[fuelType]} trouvée dans un rayon de {stationRadiusKm} km. Essayez d&apos;élargir le rayon.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredStations.map((st) => {
                const selectedPrice = st.prices[fuelType];
                if (!selectedPrice) return null;
                const isCheapest = cheapestStationPrice !== null && selectedPrice.price === cheapestStationPrice;
                const isApplied = appliedStationId === st.id;
                const otherFuels = (Object.keys(st.prices) as FuelType[])
                  .filter((k) => k !== fuelType)
                  .slice(0, 3)
                  .map((k) => `${FUEL_LABELS[k]} ${formatNumber(st.prices[k]?.price, 3)}€`)
                  .join(' • ');

                const wazeStationUrl = `https://waze.com/ul?ll=${st.lat},${st.lng}&navigate=yes`;
                const gmapsStationUrl = `https://www.google.com/maps/dir/?api=1&destination=${st.lat},${st.lng}&travelmode=driving`;

                return (
                  <article
                    key={st.id}
                    className={`rounded-2xl border p-5 transition-colors bg-white dark:bg-[#111C33] ${
                      isCheapest
                        ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-800/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <FuelBrandBadge
                          brandName={st.brandName}
                          brandShortName={st.brandShortName}
                          stationName={st.stationName}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {isCheapest && (
                              <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                                Moins chère
                              </span>
                            )}
                            {st.automate24 && (
                              <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
                                24h/24
                              </span>
                            )}
                            <span className="font-mono-nums text-xs font-semibold text-slate-500 dark:text-slate-400">
                              à {formatNumber(st.distanceKm, 1)} km
                            </span>
                          </div>
                          <h3 className="mt-1 font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                            {st.brandName &&
                            !st.brandName.toLowerCase().includes('sans enseigne')
                              ? st.brandName
                              : st.stationName || st.adresse || 'Station-service'}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {st.adresse} · {st.cp} {st.ville}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="font-mono-nums text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                          {formatNumber(selectedPrice.price, 3)}
                          <span className="ml-0.5 text-xs font-normal">€/L</span>
                        </p>
                        <p className="text-[11px] text-slate-400">
                          MàJ {formatDateTimeFr(selectedPrice.updatedAt)}
                        </p>
                      </div>
                    </div>

                    {otherFuels && (
                      <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        Autres : {otherFuels}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApplyFuelPrice(st.id, selectedPrice.price)}
                        className={`flex-1 min-w-[140px] min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                          isApplied
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-emerald-600 hover:text-white'
                        }`}
                      >
                        {isApplied ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Tarif appliqué !</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>Appliquer ce prix</span>
                          </>
                        )}
                      </button>

                      <a
                        href={wazeStationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
                      >
                        <span>Waze</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>

                      <a
                        href={gmapsStationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <span>Maps</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ÉVÉNEMENTS & PICS VTC */}
      {subTab === 'events' && !eventsUnlocked && (
        <FeatureLockCard feature="events_radar" />
      )}

      {subTab === 'events' && eventsUnlocked && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEventDaysAhead(1)}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    eventDaysAhead === 1
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  24 heures
                </button>
                <button
                  type="button"
                  onClick={() => setEventDaysAhead(7)}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    eventDaysAhead === 7
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  7 jours
                </button>

                <button
                  type="button"
                  onClick={() => setOnlyVtcPeaks((v) => !v)}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    onlyVtcPeaks
                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {onlyVtcPeaks ? 'Filtre : Concerts, Spectacles, Sport, Salons' : 'Tous les événements'}
                </button>
                <UnlockCountdownBadge feature="events_radar" />
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Rayon événements"
                  value={eventRadiusKm}
                  onChange={(e) => setEventRadiusKm(Number(e.target.value))}
                  className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value={10}>Rayon 10 km</option>
                  <option value={20}>Rayon 20 km</option>
                  <option value={40}>Rayon 40 km</option>
                </select>

                <button
                  type="button"
                  onClick={() => void loadEvents()}
                  disabled={eventsLoading || !radarZone}
                  aria-label="Actualiser les événements"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${eventsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <p className="border-t border-slate-100 dark:border-slate-800 pt-3 text-xs text-slate-500 dark:text-slate-400">
              {events.length} événement{events.length > 1 ? 's' : ''} à venir — horaires et sorties issues d&apos;OpenAgenda. Note : les grands matchs de football (Ligue 1 / Ligue des Champions) ne sont pas toujours publiés dans cette base publique.
            </p>
          </section>

          {eventsError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-600 dark:text-red-300">
              {eventsError}
            </div>
          )}

          {eventsLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-10 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-emerald-500" />
              <span>Chargement des concerts, spectacles et événements à proximité...</span>
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Aucun événement correspondant sur cette période dans un rayon de {eventRadiusKm} km. Essayez 7 jours ou « Tous les événements ».
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {events.map((ev) => {
                const timing = formatEventDayAndTimes(ev.nextTiming.begin, ev.nextTiming.end);
                const wazeEventUrl = `https://waze.com/ul?ll=${ev.lat},${ev.lng}&navigate=yes`;
                const gmapsEventUrl = `https://www.google.com/maps/dir/?api=1&destination=${ev.lat},${ev.lng}&travelmode=driving`;

                const affluenceBadgeClass =
                  ev.affluence === 'forte'
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : ev.affluence === 'moyenne'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300';

                const affluenceLabel =
                  ev.affluence === 'forte'
                    ? 'Forte affluence estimée'
                    : ev.affluence === 'moyenne'
                      ? 'Affluence moyenne'
                      : 'Événement local';

                return (
                  <article
                    key={ev.uid}
                    className={`rounded-2xl border p-5 bg-white dark:bg-[#111C33] flex flex-col justify-between gap-4 ${
                      ev.affluence === 'forte'
                        ? 'border-amber-500/50'
                        : 'border-slate-200 dark:border-slate-800/80'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
                            {ev.categoryLabel}
                          </span>
                          <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${affluenceBadgeClass}`}>
                            {affluenceLabel}
                          </span>
                          {timing.isOngoing && (
                            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                              En cours
                            </span>
                          )}
                        </div>
                        <span className="font-mono-nums text-xs font-semibold text-slate-500 dark:text-slate-400">
                          à {formatNumber(ev.distanceKm, 1)} km
                        </span>
                      </div>

                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white leading-snug">
                        {ev.title}
                      </h3>

                      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                        <p className="flex items-start gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>
                            <strong>{ev.venue}</strong>
                            {ev.city ? ` — ${ev.postalCode} ${ev.city}` : ''}
                          </span>
                        </p>
                        <p className="flex items-start gap-1.5 text-slate-500 dark:text-slate-400">
                          <Users className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{ev.affluenceHint}</span>
                        </p>
                      </div>

                      <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <Clock className="h-4 w-4 text-amber-500 shrink-0" />
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {timing.dayLabel}
                          </span>
                          <span className="font-mono-nums text-slate-500 dark:text-slate-400">
                            {timing.startTime} → {timing.endTime}
                          </span>
                        </div>
                        <span className="font-mono-nums text-xs font-bold text-amber-600 dark:text-amber-400">
                          Sortie ~{timing.endTime}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={wazeEventUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-w-[110px] min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 transition-colors"
                      >
                        <span>Waze sur zone</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>

                      <a
                        href={gmapsEventUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <span>Maps</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>

                      {ev.url && (
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Voir la fiche événement"
                          className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
      {/* TAB 3: GARES & AÉROPORTS */}
      {subTab === 'transit' && (
        <TransitRadarSection
          radarZone={
            radarZone
              ? { lat: radarZone.lat, lng: radarZone.lng, label: radarZone.label }
              : coords
                ? { lat: coords.lat, lng: coords.lng, label: 'Position GPS' }
                : null
          }
        />
      )}
    </div>
  );
};
