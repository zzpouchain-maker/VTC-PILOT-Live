import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  hasPlanAccess,
  OCR_DAILY_VIDEO_LIMITS,
  OcrQuotaFeature,
  PaidPlanTier,
  parsePlanTier,
  PlanTier,
} from '../lib/plans';
import { supabase } from '../lib/supabase';
import { UnlockFeature, UserUnlock } from '../types/vtc';
import { useAuth } from './useAuth';

export interface FeatureMeta {
  id: UnlockFeature;
  title: string;
  subtitle: string;
  bullets: string[];
  videoDurationHours: number;
  requiredTier: PaidPlanTier;
  /** When true, feature requires an active paid subscription (no 24h rewarded video unlock). */
  subscriptionOnly?: boolean;
}

export const FEATURE_META: Record<UnlockFeature, FeatureMeta> = {
  ocr_bulle: {
    id: 'ocr_bulle',
    title: 'Scan OCR & Bulle flottante',
    subtitle: 'Analyse instantanée de vos captures Uber, Bolt, Heetch et bulle radar.',
    bullets: [
      'Lecture automatique ou par capture d’écran en 1 clic',
      'Bulle néon en direct avec note sur 10, €/km, €/h, approche et risque bouchons',
      'Validation ACCEPTER / REFUSER reliée à votre historique',
    ],
    videoDurationHours: 24,
    requiredTier: 'pro',
  },
  csv_import: {
    id: 'csv_import',
    title: 'Import CSV Uber / Bolt / Heetch',
    subtitle: 'Importez vos relevés hebdomadaires en quelques secondes, sans doublons.',
    bullets: [
      'Détection auto des colonnes et montants (gains nets ou brut − commission)',
      'Traitement 100 % local dans votre navigateur, aucun fichier conservé',
      'Exclusion automatique des doublons et lignes de totaux',
    ],
    videoDurationHours: 24,
    requiredTier: 'pro',
  },
  stats_analyse: {
    id: 'stats_analyse',
    title: 'Statistiques & Historique avancé',
    subtitle: 'Graphiques d’évolution, moyennes par plateforme et historique complet.',
    bullets: [
      'Moyennes détaillées par plateforme (Uber, Bolt, Heetch, Privées)',
      'Courbes et barres de rentabilité par jour',
      'Historique complet sans limite (Mois, Année, Tout)',
    ],
    videoDurationHours: 24,
    requiredTier: 'pro',
  },
  events_radar: {
    id: 'events_radar',
    title: 'Événements & Pics de demande VTC',
    subtitle: 'Concerts, spectacles, salons et heures de sortie autour de vous.',
    bullets: [
      'Horaires de début et heure de sortie estimée pour anticiper les courses',
      'Indicateur d’affluence selon la salle ou la capacité du lieu',
      'Navigation directe Waze et Google Maps vers la zone de prise en charge',
    ],
    videoDurationHours: 24,
    requiredTier: 'pro',
  },
  ocr_justificatifs: {
    id: 'ocr_justificatifs',
    title: 'Scan OCR factures & tickets',
    subtitle: 'Extraction auto de vos tickets carburant, factures garage, péages et parkings.',
    bullets: [
      'Pré-remplissage HT, TVA, TTC, date, fournisseur et kilométrage',
      'Mise à jour automatique du compteur estimé et des dépenses Finances',
      'Aucune image sauvegardée après l’analyse',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
  stats_zones: {
    id: 'stats_zones',
    title: 'Créneaux & Zones les plus rentables',
    subtitle: 'Analysez vos heures, jours et villes d’arrivée les plus rentables sur vos courses réelles.',
    bullets: [
      'Classement de vos créneaux horaires (nuit, matinée, pointe soir...) en €/h et €/km',
      'Comparatif des jours de la semaine les plus performants',
      'Top des villes et zones d’arrivée qui paient le mieux',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
  finances_compta: {
    id: 'finances_compta',
    title: 'Finances, TVA & Coût réel/km',
    subtitle: 'Pilotez votre revenu net réel, la TVA / CA3, l’URSSAF et votre coût de revient au km.',
    bullets: [
      'Coût de revient réel au km (moyenne pondérée & historique 3/6/12 mois)',
      'Calcul automatique de la TVA collectée, déductible et à reverser',
      'Simulation Salaire souhaité, Reste et Cotisations URSSAF / ACRE',
      'Gestion des frais fixes reconduits, ponctuels et synthèse complète',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
  finances_comparatif: {
    id: 'finances_comparatif',
    title: 'Analyse comparative M vs M-1',
    subtitle: 'Comparez votre mois en cours au mois précédent à même date.',
    bullets: [
      'Indicateur En avance / En retard calculé au jour près',
      'Écart de CA Brut, Marge nette, kilomètres et moyenne par jour',
      'Barres visuelles comparatives immédiates',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
  finances_export: {
    id: 'finances_export',
    title: 'Export comptable mensuel (CSV & PDF)',
    subtitle: 'Téléchargez votre récapitulatif mensuel prêt pour Excel et votre bilan PDF.',
    bullets: [
      'Export CSV / Excel complet avec détail des courses, commissions et charges',
      'Récapitulatif PDF mensuel prêt à transmettre à votre comptable',
      'Ventilation TVA, carburant et cotisations URSSAF / ACRE incluse',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
  transit_radar: {
    id: 'transit_radar',
    title: 'Radar gares SNCF en direct',
    subtitle: 'Débloquez toutes les gares de France avec le tableau complet des arrivées et départs (1 favori gratuit & essai vidéo 24 h).',
    bullets: [
      'Toutes les grandes gares SNCF et recherche partout en France (au lieu d’1 favori)',
      'Tableau complet des arrivées et départs, voies, retards et types de trains',
      'Navigation directe Waze et Google Maps vers les zones de prise en charge',
    ],
    videoDurationHours: 24,
    requiredTier: 'pro',
  },
  airport_radar: {
    id: 'airport_radar',
    title: 'Radar aéroports & vols en direct',
    subtitle: 'Arrivées d’aéroports en temps réel, terminaux, retards et suivi de numéro de vol — réservé aux abonnés PRO & PREMIUM.',
    bullets: [
      'Jusqu’à 5 aéroports favoris en PRO (illimité en PREMIUM)',
      'Recherche directe par numéro de vol (ex. AF123, DL152), terminal et tapis bagages',
      'Navigation directe Waze et Google Maps vers les zones de dépose / prise en charge',
    ],
    videoDurationHours: 0,
    requiredTier: 'pro',
    subscriptionOnly: true,
  },
  transit_alerts: {
    id: 'transit_alerts',
    title: 'Alertes retards & pics d’affluence',
    subtitle: 'Anticipez les vagues d’arrivées et les retards majeurs pour vous placer avant tout le monde.',
    bullets: [
      'Détection automatique des retards ≥ 10 min et vagues d’arrivées en direct',
      'Prévision visuelle des créneaux de forte affluence par tranches de 30 min',
      'Filtre rapide TGV / Grande vitesse & rafraîchissement automatique',
    ],
    videoDurationHours: 24,
    requiredTier: 'premium',
  },
};

export const ALL_UNLOCK_FEATURES: UnlockFeature[] = [
  'ocr_bulle',
  'csv_import',
  'stats_analyse',
  'events_radar',
  'transit_radar',
  'airport_radar',
  'ocr_justificatifs',
  'stats_zones',
  'transit_alerts',
  'finances_compta',
  'finances_comparatif',
  'finances_export',
];

const FALLBACK_UNLOCKS_PREFIX = 'vtc_pilot_user_unlocks_v1_';
const OCR_QUOTA_PREFIX = 'vtc_pilot_ocr_quota_v1_';

export interface OcrQuotaStatus {
  unlimited: boolean;
  used: number;
  limit: number;
  remaining: number;
  exhausted: boolean;
}

interface StoredOcrQuota {
  date: string;
  ocr_bulle: number;
  ocr_justificatifs: number;
}

function getTodayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function emptyOcrQuota(): StoredOcrQuota {
  return {
    date: getTodayKey(),
    ocr_bulle: 0,
    ocr_justificatifs: 0,
  };
}

function readOcrQuota(userId?: string): StoredOcrQuota {
  const today = getTodayKey();
  if (!userId) return emptyOcrQuota();
  try {
    const raw = localStorage.getItem(`${OCR_QUOTA_PREFIX}${userId}`);
    if (!raw) return emptyOcrQuota();
    const parsed = JSON.parse(raw) as Partial<StoredOcrQuota>;
    if (parsed.date !== today) return emptyOcrQuota();
    return {
      date: today,
      ocr_bulle: Math.max(0, Math.floor(Number(parsed.ocr_bulle) || 0)),
      ocr_justificatifs: Math.max(0, Math.floor(Number(parsed.ocr_justificatifs) || 0)),
    };
  } catch {
    return emptyOcrQuota();
  }
}

function writeOcrQuota(userId: string | undefined, next: StoredOcrQuota) {
  if (!userId) return;
  try {
    localStorage.setItem(`${OCR_QUOTA_PREFIX}${userId}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

declare global {
  interface Window {
    VtcPilotNative?: {
      showRewardedAd?: (feature: UnlockFeature) => Promise<boolean>;
      purchaseProSubscription?: (tier?: PaidPlanTier) => Promise<boolean>;
      restorePurchases?: () => Promise<boolean>;
      openSubscriptionManagement?: () => Promise<boolean> | boolean;
      getPermissionStatus?: () => Promise<{
        camera?: boolean;
        location?: boolean;
        overlay?: boolean;
      }>;
      requestPermission?: (permission: 'camera' | 'location' | 'overlay') => Promise<boolean>;
      openOverlayPermissionSettings?: () => Promise<boolean> | boolean;
      openAppSettings?: () => Promise<boolean> | boolean;
      startFloatingBubble?: () => Promise<boolean>;
      stopFloatingBubble?: () => Promise<boolean> | boolean;
      updateFloatingBubbleOffer?: (payloadJson: string) => void;
      clearFloatingBubbleOffer?: () => void;
      showFloatingBubbleMessage?: (message: string) => void;
    };
    AndroidBridge?: {
      startFloatingBubble?: (callbackId: string) => void;
      stopFloatingBubble?: () => void;
      updateFloatingBubbleOffer?: (payloadJson: string) => void;
      clearFloatingBubbleOffer?: () => void;
      showFloatingBubbleMessage?: (message: string) => void;
      showRewardedAd?: (callbackId: string, feature: string) => void;
      purchaseProSubscription?: (callbackId: string, tier: string) => void;
      restorePurchases?: (callbackId: string) => void;
      openSubscriptionManagement?: () => void;
      getPermissionStatusJson?: () => string;
      requestPermission?: (callbackId: string, perm: string) => void;
      openOverlayPermissionSettings?: () => void;
      openAppSettings?: () => void;
    };
    __vtcNativeResolve?: (id: string, value: unknown) => void;
    __vtcCallAsync?: (fn: (id: string) => void) => Promise<boolean>;
  }
}

export function ensureNativeBridgePolyfill(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.VtcPilotNative?.startFloatingBubble) return true;
  const bridge = window.AndroidBridge;
  if (!bridge) return false;

  if (!window.__vtcNativeResolve) {
    const pending: Record<string, (val: boolean) => void> = {};
    let seq = 0;
    window.__vtcNativeResolve = (id: string, value: unknown) => {
      const fn = pending[id];
      if (fn) {
        fn(Boolean(value));
        delete pending[id];
      }
    };
    window.__vtcCallAsync = (fn: (id: string) => void) =>
      new Promise<boolean>((resolve) => {
        const id = `cb_${++seq}`;
        pending[id] = resolve;
        fn(id);
      });
  }

  const callAsync = window.__vtcCallAsync!;
  window.VtcPilotNative = {
    ...(window.VtcPilotNative || {}),
    ...(bridge.showRewardedAd
      ? { showRewardedAd: (feature) => callAsync((id) => bridge.showRewardedAd!(id, String(feature || ''))) }
      : {}),
    ...(bridge.purchaseProSubscription
      ? {
          purchaseProSubscription: (tier) =>
            callAsync((id) => bridge.purchaseProSubscription!(id, String(tier || 'pro'))),
        }
      : {}),
    ...(bridge.restorePurchases
      ? { restorePurchases: () => callAsync((id) => bridge.restorePurchases!(id)) }
      : {}),
    ...(bridge.openSubscriptionManagement
      ? {
          openSubscriptionManagement: () => {
            bridge.openSubscriptionManagement!();
            return true;
          },
        }
      : {}),
    ...(bridge.getPermissionStatusJson
      ? {
          getPermissionStatus: async () => {
            try {
              return JSON.parse(bridge.getPermissionStatusJson!()) as {
                camera?: boolean;
                location?: boolean;
                overlay?: boolean;
              };
            } catch {
              return {};
            }
          },
        }
      : {}),
    ...(bridge.requestPermission
      ? { requestPermission: (perm) => callAsync((id) => bridge.requestPermission!(id, String(perm || ''))) }
      : {}),
    ...(bridge.openOverlayPermissionSettings
      ? {
          openOverlayPermissionSettings: () => {
            bridge.openOverlayPermissionSettings!();
            return true;
          },
        }
      : {}),
    ...(bridge.openAppSettings
      ? {
          openAppSettings: () => {
            bridge.openAppSettings!();
            return true;
          },
        }
      : {}),
    ...(bridge.startFloatingBubble
      ? { startFloatingBubble: () => callAsync((id) => bridge.startFloatingBubble!(id)) }
      : {}),
    ...(bridge.stopFloatingBubble
      ? {
          stopFloatingBubble: () => {
            bridge.stopFloatingBubble!();
            return true;
          },
        }
      : {}),
    ...(bridge.updateFloatingBubbleOffer
      ? {
          updateFloatingBubbleOffer: (payloadJson: string) =>
            bridge.updateFloatingBubbleOffer!(String(payloadJson || '')),
        }
      : {}),
    ...(bridge.clearFloatingBubbleOffer
      ? { clearFloatingBubbleOffer: () => bridge.clearFloatingBubbleOffer!() }
      : {}),
    ...(bridge.showFloatingBubbleMessage
      ? {
          showFloatingBubbleMessage: (message: string) =>
            bridge.showFloatingBubbleMessage!(String(message || '')),
        }
      : {}),
  };

  return Boolean(window.VtcPilotNative?.startFloatingBubble);
}

export function formatRemainingDuration(ms: number): string {
  if (ms <= 0) return 'Expiré';
  const totalMin = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours <= 0) return `${mins} min`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

interface EntitlementsContextValue {
  planTier: PlanTier;
  nativePlanTier: PlanTier;
  isPro: boolean;
  isPremium: boolean;
  isNativePro: boolean;
  unlocks: Partial<Record<UnlockFeature, string>>;
  loadingUnlocks: boolean;
  nowMs: number;
  isFeatureUnlocked: (feature: UnlockFeature) => boolean;
  getUnlockRemainingMs: (feature: UnlockFeature) => number;
  getOcrQuotaStatus: (feature: OcrQuotaFeature) => OcrQuotaStatus;
  consumeOcrQuota: (feature: OcrQuotaFeature) => boolean;
  syncOcrQuotaFromServer: (feature: OcrQuotaFeature, used: number, dateStr?: string) => void;
  refreshOcrQuotas: () => Promise<void>;
  resetOcrQuotas: () => void;
  paywallFeature: UnlockFeature | null;
  openPaywall: (feature: UnlockFeature) => void;
  closePaywall: () => void;
  unlockFeatureWithVideo: (feature: UnlockFeature) => Promise<{ ok: boolean; error?: string }>;
  refreshUnlocks: () => Promise<void>;
}

const EntitlementsContext = createContext<EntitlementsContextValue | null>(null);

function readFallbackUnlocks(userId?: string): Partial<Record<UnlockFeature, string>> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(`${FALLBACK_UNLOCKS_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed || {};
  } catch {
    return {};
  }
}

function writeFallbackUnlocks(
  userId: string | undefined,
  next: Partial<Record<UnlockFeature, string>>
) {
  if (!userId) return;
  try {
    localStorage.setItem(`${FALLBACK_UNLOCKS_PREFIX}${userId}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export const EntitlementsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, profile } = useAuth();
  const [unlocks, setUnlocks] = useState<Partial<Record<UnlockFeature, string>>>({});
  const [loadingUnlocks, setLoadingUnlocks] = useState(false);
  const [paywallFeature, setPaywallFeature] = useState<UnlockFeature | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [ocrQuota, setOcrQuota] = useState<StoredOcrQuota>(() => emptyOcrQuota());

  useEffect(() => {
    setOcrQuota(readOcrQuota(user?.id));
  }, [user?.id]);

  const nativePlanTier = parsePlanTier(profile?.statut_abonnement);
  const isNativePro = nativePlanTier === 'pro' || nativePlanTier === 'premium';
  const planTier: PlanTier = nativePlanTier;
  const isPremium = planTier === 'premium';
  const isPro = planTier === 'pro' || planTier === 'premium';

  // Tick every 30s so countdown badges update smoothly and roll over OCR quotas at midnight
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      setOcrQuota((prev) => (prev.date === getTodayKey() ? prev : emptyOcrQuota()));
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshUnlocks = useCallback(async () => {
    if (!user) {
      setUnlocks({});
      return;
    }
    setLoadingUnlocks(true);
    try {
      const fallback = readFallbackUnlocks(user.id);
      const { data, error } = await supabase
        .from('user_unlocks')
        .select('feature, unlock_until')
        .eq('user_id', user.id);

      const merged: Partial<Record<UnlockFeature, string>> = { ...fallback };
      if (!error && data) {
        for (const row of data as Array<Pick<UserUnlock, 'feature' | 'unlock_until'>>) {
          if (row.feature && row.unlock_until) {
            const existingMs = merged[row.feature] ? new Date(merged[row.feature]!).getTime() : 0;
            const dbMs = new Date(row.unlock_until).getTime();
            if (dbMs >= existingMs) {
              merged[row.feature] = row.unlock_until;
            }
          }
        }
      }

      setUnlocks(merged);
      setNowMs(Date.now());
    } finally {
      setLoadingUnlocks(false);
    }
  }, [user]);

  const refreshOcrQuotas = useCallback(async () => {
    if (!user) return;
    try {
      const { data, error } = await supabase.rpc('get_ocr_daily_quota_status');
      if (error || !data || typeof data !== 'object') return;
      const payload = data as {
        date?: string;
        ocr_bulle?: { used?: number };
        ocr_justificatifs?: { used?: number };
      };
      const serverDate = typeof payload.date === 'string' && payload.date ? payload.date : getTodayKey();
      const next: StoredOcrQuota = {
        date: serverDate,
        ocr_bulle: Math.max(0, Math.floor(Number(payload.ocr_bulle?.used) || 0)),
        ocr_justificatifs: Math.max(0, Math.floor(Number(payload.ocr_justificatifs?.used) || 0)),
      };
      writeOcrQuota(user.id, next);
      setOcrQuota(next);
    } catch {
      // RPC not created yet — keep local fallback cleanly
    }
  }, [user]);

  useEffect(() => {
    void refreshUnlocks();
    void refreshOcrQuotas();
  }, [refreshUnlocks, refreshOcrQuotas]);

  useEffect(() => {
    if (!user) {
      setPaywallFeature(null);
    }
  }, [user]);

  const getUnlockRemainingMs = useCallback(
    (feature: UnlockFeature): number => {
      const meta = FEATURE_META[feature];
      if (meta && hasPlanAccess(planTier, meta.requiredTier)) {
        return Number.POSITIVE_INFINITY;
      }
      if (meta?.subscriptionOnly) {
        return 0;
      }
      const untilIso = unlocks[feature];
      if (!untilIso) return 0;
      const diff = new Date(untilIso).getTime() - nowMs;
      return diff > 0 ? diff : 0;
    },
    [planTier, unlocks, nowMs]
  );

  const isFeatureUnlocked = useCallback(
    (feature: UnlockFeature): boolean => {
      const meta = FEATURE_META[feature];
      if (meta && hasPlanAccess(planTier, meta.requiredTier)) {
        return true;
      }
      return getUnlockRemainingMs(feature) > 0;
    },
    [planTier, getUnlockRemainingMs]
  );

  const getOcrQuotaStatus = useCallback(
    (feature: OcrQuotaFeature): OcrQuotaStatus => {
      const meta = FEATURE_META[feature];
      const limit = OCR_DAILY_VIDEO_LIMITS[feature];
      if (meta && hasPlanAccess(planTier, meta.requiredTier)) {
        return {
          unlimited: true,
          used: 0,
          limit,
          remaining: Number.POSITIVE_INFINITY,
          exhausted: false,
        };
      }
      const today = getTodayKey();
      const current = ocrQuota.date === today ? ocrQuota : emptyOcrQuota();
      const used = current[feature] || 0;
      const remaining = Math.max(0, limit - used);
      return {
        unlimited: false,
        used,
        limit,
        remaining,
        exhausted: remaining <= 0,
      };
    },
    [planTier, ocrQuota]
  );

  const consumeOcrQuota = useCallback(
    (feature: OcrQuotaFeature): boolean => {
      const meta = FEATURE_META[feature];
      if (meta && hasPlanAccess(planTier, meta.requiredTier)) {
        return true;
      }
      const current = readOcrQuota(user?.id);
      const limit = OCR_DAILY_VIDEO_LIMITS[feature];
      if (current[feature] >= limit) {
        setOcrQuota(current);
        return false;
      }
      const next: StoredOcrQuota = {
        ...current,
        [feature]: current[feature] + 1,
      };
      writeOcrQuota(user?.id, next);
      setOcrQuota(next);
      return true;
    },
    [planTier, user?.id]
  );

  const syncOcrQuotaFromServer = useCallback(
    (feature: OcrQuotaFeature, used: number, dateStr?: string) => {
      const today = dateStr || getTodayKey();
      const safeUsed = Math.max(0, Math.floor(Number(used) || 0));
      setOcrQuota((prev) => {
        const base = prev.date === today ? prev : { date: today, ocr_bulle: 0, ocr_justificatifs: 0 };
        const next: StoredOcrQuota = {
          ...base,
          date: today,
          [feature]: safeUsed,
        };
        writeOcrQuota(user?.id, next);
        return next;
      });
    },
    [user?.id]
  );

  const resetOcrQuotas = useCallback(() => {
    const fresh = emptyOcrQuota();
    writeOcrQuota(user?.id, fresh);
    setOcrQuota(fresh);
  }, [user?.id]);

  const openPaywall = useCallback((feature: UnlockFeature) => {
    setPaywallFeature(feature);
  }, []);

  const closePaywall = useCallback(() => {
    setPaywallFeature(null);
  }, []);

  const unlockFeatureWithVideo = useCallback(
    async (feature: UnlockFeature): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Utilisateur non connecté.' };

      const meta = FEATURE_META[feature];
      if (meta?.subscriptionOnly) {
        return {
          ok: false,
          error: 'Cette fonctionnalité est réservée aux abonnés PRO & PREMIUM.',
        };
      }

      const durationHours = meta?.videoDurationHours || 24;
      const unlockUntilIso = new Date(Date.now() + durationHours * 3600 * 1000).toISOString();

      setUnlocks((prev) => {
        const nextMap: Partial<Record<UnlockFeature, string>> = {
          ...prev,
          [feature]: unlockUntilIso,
        };
        writeFallbackUnlocks(user.id, nextMap);
        return nextMap;
      });
      setNowMs(Date.now());

      try {
        const { error } = await supabase.from('user_unlocks').upsert(
          {
            user_id: user.id,
            feature,
            unlock_until: unlockUntilIso,
          },
          { onConflict: 'user_id,feature' }
        );

        if (error) {
          return { ok: true };
        }
      } catch {
        // Ignore network error, local fallback already active
      }

      return { ok: true };
    },
    [user]
  );

  const value = useMemo<EntitlementsContextValue>(
    () => ({
      planTier,
      nativePlanTier,
      isPro,
      isPremium,
      isNativePro,
      unlocks,
      loadingUnlocks,
      nowMs,
      isFeatureUnlocked,
      getUnlockRemainingMs,
      getOcrQuotaStatus,
      consumeOcrQuota,
      syncOcrQuotaFromServer,
      refreshOcrQuotas,
      resetOcrQuotas,
      paywallFeature,
      openPaywall,
      closePaywall,
      unlockFeatureWithVideo,
      refreshUnlocks,
    }),
    [
      planTier,
      nativePlanTier,
      isPro,
      isPremium,
      isNativePro,
      unlocks,
      loadingUnlocks,
      nowMs,
      isFeatureUnlocked,
      getUnlockRemainingMs,
      getOcrQuotaStatus,
      consumeOcrQuota,
      syncOcrQuotaFromServer,
      refreshOcrQuotas,
      resetOcrQuotas,
      paywallFeature,
      openPaywall,
      closePaywall,
      unlockFeatureWithVideo,
      refreshUnlocks,
    ]
  );

  return <EntitlementsContext.Provider value={value}>{children}</EntitlementsContext.Provider>;
};

export function useEntitlements() {
  const ctx = useContext(EntitlementsContext);
  if (!ctx) {
    throw new Error('useEntitlements must be used inside EntitlementsProvider');
  }
  return ctx;
}
