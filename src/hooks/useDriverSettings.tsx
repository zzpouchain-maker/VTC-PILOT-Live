import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { DriverSettings, FiscalStatus } from '../types/vtc';
import { useAuth } from './useAuth';

const STORAGE_KEY_PREFIX = 'vtc_pilot_driver_settings_v1_';
const STORAGE_TS_PREFIX = 'vtc_pilot_driver_settings_ts_v1_';

export function getUrssafRatePct(
  statutFiscal: FiscalStatus,
  acre: boolean,
  fallbackPct = 21.2
): number {
  switch (statutFiscal) {
    case 'Auto Entrepreneur':
    case 'Micro-entreprise':
      return acre ? 10.6 : 21.2;
    case 'EURL (IS)':
    case 'EURL (IR)':
    case 'Entreprise Individuelle':
      return acre ? 22.5 : 45;
    case 'SASU (IS)':
      return acre ? 37.5 : 75;
    case 'SASU / EURL (IS)':
      return acre ? 30 : 60;
    default:
      return fallbackPct;
  }
}

const DEFAULT_SETTINGS: DriverSettings = {
  niveauAbonnement: 'Free',
  commissionUber: 25,
  commissionBolt: 20,
  commissionHeetch: 15,
  commissionAutre: 0,
  statutFiscal: 'Auto Entrepreneur',
  acre: false,
  tauxCotisationSociete: 21.2,
  tvaApplicable: true,
  salaireSouhaite: 0,
  prixCarburant: 1.82,
  consommation: 6.5,
  villeFinService: 'Paris',
  seuilVert: 1.6,
  seuilRouge: 1.0,
  seuilRentabilite: 28,
  objectifSession: 200,
  joursTravailParSemaine: 5,
  alerteBouchonsActive: true,
  seuilAlerteBouchonsPct: 15,
  theme: 'dark',
};

interface DriverSettingsContextValue {
  settings: DriverSettings;
  updateSettings: (patch: Partial<DriverSettings>) => void;
  resetSettings: () => void;
  getCommissionForPlatform: (platform: string) => number;
  computeCourseEconomics: (params: {
    prix: number;
    distanceKm: number;
    dureeMin: number;
    platform: string;
    isPrivate?: boolean;
  }) => {
    commissionPct: number;
    commissionAmount: number;
    caNetPlateforme: number;
    coutCarburant: number;
    margeNette: number;
    euroKmBrut: number;
    euroKmNet: number;
    euroHeureBrut: number;
    euroHeureNet: number;
    verdict: 'RENTABLE' | 'MOYEN' | 'A_EVITER';
  };
}

const DriverSettingsContext = createContext<DriverSettingsContextValue | null>(null);

function readLocalSettingsRaw(userId?: string): { data: DriverSettings | null; ts: number } {
  if (!userId) return { data: null, ts: 0 };
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${userId}`);
    const rawTs = localStorage.getItem(`${STORAGE_TS_PREFIX}${userId}`);
    const ts = rawTs ? Number(rawTs) || 0 : 0;
    if (raw) {
      return {
        data: { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<DriverSettings>) },
        ts,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { data: null, ts: 0 };
}

function writeLocalSettings(userId: string | undefined, data: DriverSettings, ts?: number) {
  if (!userId) return;
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${userId}`, JSON.stringify(data));
    if (ts !== undefined) {
      localStorage.setItem(`${STORAGE_TS_PREFIX}${userId}`, String(ts));
    }
  } catch {
    // Ignore storage errors
  }
}

function readUserSettings(userId?: string): DriverSettings {
  return readLocalSettingsRaw(userId).data ?? DEFAULT_SETTINGS;
}

export const DriverSettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const userId = user?.id;
  const syncTimerRef = useRef<number | null>(null);
  const hydratedUserRef = useRef<string | null>(null);

  const [state, setState] = useState<{ ownerId: string | undefined; data: DriverSettings }>(() => ({
    ownerId: userId,
    data: readUserSettings(userId),
  }));

  // Clean up pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
  }, []);

  // Hydrate from Supabase user_metadata on login / user switch so settings persist across devices, URLs, and republications
  useEffect(() => {
    if (!userId) {
      hydratedUserRef.current = null;
      setState({ ownerId: undefined, data: DEFAULT_SETTINGS });
      return;
    }

    const local = readLocalSettingsRaw(userId);
    const meta = (user?.user_metadata || {}) as {
      driver_settings?: Partial<DriverSettings>;
      driver_settings_updated_at?: number;
    };
    const remote =
      meta.driver_settings && typeof meta.driver_settings === 'object'
        ? meta.driver_settings
        : null;
    const remoteTs = Number(meta.driver_settings_updated_at || 0);

    if (hydratedUserRef.current !== userId) {
      hydratedUserRef.current = userId;

      if (remote && remoteTs >= local.ts) {
        const merged: DriverSettings = { ...DEFAULT_SETTINGS, ...remote };
        writeLocalSettings(userId, merged, remoteTs);
        setState({ ownerId: userId, data: merged });
      } else if (local.data) {
        setState({ ownerId: userId, data: local.data });
        // First-time migration: back up existing browser-saved settings to Supabase account
        if (!remote || local.ts > remoteTs) {
          const uploadTs = local.ts || Date.now();
          writeLocalSettings(userId, local.data, uploadTs);
          void supabase.auth.updateUser({
            data: {
              driver_settings: local.data,
              driver_settings_updated_at: uploadTs,
            },
          });
        }
      } else if (remote) {
        const merged: DriverSettings = { ...DEFAULT_SETTINGS, ...remote };
        writeLocalSettings(userId, merged, remoteTs || Date.now());
        setState({ ownerId: userId, data: merged });
      } else {
        setState({ ownerId: userId, data: DEFAULT_SETTINGS });
      }
      return;
    }

    // Same user already hydrated: only apply remote if strictly newer than local
    if (remote && remoteTs > local.ts) {
      const merged: DriverSettings = { ...DEFAULT_SETTINGS, ...remote };
      writeLocalSettings(userId, merged, remoteTs);
      setState({ ownerId: userId, data: merged });
    }
  }, [userId, user]);

  const settings = state.ownerId === userId ? state.data : readUserSettings(userId);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const persistToCloudDebounced = (targetUserId: string, nextData: DriverSettings, ts: number) => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      syncTimerRef.current = null;
      void supabase.auth.updateUser({
        data: {
          driver_settings: nextData,
          driver_settings_updated_at: ts,
        },
      });
    }, 650);
  };

  const updateSettings = (patch: Partial<DriverSettings>) => {
    const ts = Date.now();
    setState((prev) => {
      const base = prev.ownerId === userId ? prev.data : readUserSettings(userId);
      const nextData: DriverSettings = { ...base, ...patch };
      if (userId) {
        writeLocalSettings(userId, nextData, ts);
        persistToCloudDebounced(userId, nextData, ts);
      }
      return {
        ownerId: userId,
        data: nextData,
      };
    });
  };

  const resetSettings = () => {
    const ts = Date.now();
    if (userId) {
      writeLocalSettings(userId, DEFAULT_SETTINGS, ts);
      persistToCloudDebounced(userId, DEFAULT_SETTINGS, ts);
    }
    setState({
      ownerId: userId,
      data: DEFAULT_SETTINGS,
    });
  };

  const getCommissionForPlatform = (platform: string) => {
    const p = platform.trim().toLowerCase();
    if (p.includes('uber')) return settings.commissionUber;
    if (p.includes('bolt')) return settings.commissionBolt;
    if (p.includes('heetch')) return settings.commissionHeetch;
    if (p.includes('priv')) return 0;
    return settings.commissionAutre;
  };

  const computeCourseEconomics: DriverSettingsContextValue['computeCourseEconomics'] = ({
    prix,
    distanceKm,
    dureeMin,
    platform,
    isPrivate = false,
  }) => {
    const commissionPct = isPrivate ? 0 : getCommissionForPlatform(platform);
    const commissionAmount = (prix * commissionPct) / 100;
    const caNetPlateforme = prix - commissionAmount;
    const coutCarburant = (distanceKm * settings.consommation * settings.prixCarburant) / 100;
    const margeNette = caNetPlateforme - coutCarburant;

    const euroKmBrut = distanceKm > 0 ? prix / distanceKm : 0;
    const euroKmNet = distanceKm > 0 ? margeNette / distanceKm : 0;
    const hours = dureeMin > 0 ? dureeMin / 60 : 0;
    const euroHeureBrut = hours > 0 ? prix / hours : 0;
    const euroHeureNet = hours > 0 ? margeNette / hours : 0;

    let verdict: 'RENTABLE' | 'MOYEN' | 'A_EVITER' = 'MOYEN';
    if (euroKmBrut >= settings.seuilVert && euroHeureBrut >= settings.seuilRentabilite) {
      verdict = 'RENTABLE';
    } else if (euroKmBrut < settings.seuilRouge || euroHeureBrut < settings.seuilRentabilite * 0.7) {
      verdict = 'A_EVITER';
    }

    return {
      commissionPct,
      commissionAmount,
      caNetPlateforme,
      coutCarburant,
      margeNette,
      euroKmBrut,
      euroKmNet,
      euroHeureBrut,
      euroHeureNet,
      verdict,
    };
  };

  return (
    <DriverSettingsContext.Provider
      value={{
        settings,
        updateSettings,
        resetSettings,
        getCommissionForPlatform,
        computeCourseEconomics,
      }}
    >
      {children}
    </DriverSettingsContext.Provider>
  );
};

export function useDriverSettings() {
  const ctx = useContext(DriverSettingsContext);
  if (!ctx) throw new Error('useDriverSettings must be used inside DriverSettingsProvider');
  return ctx;
}
