import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  computeRideAverageNote,
  evaluateTrafficRisk,
  getApproachTier,
  getHourlyTier,
  getKmTier,
} from '../lib/thresholds';
import { invokeServerAnalyseCourse, supabase } from '../lib/supabase';
import { CourseAnalyse } from '../types/vtc';
import { useAuth } from './useAuth';
import { useDriverSettings } from './useDriverSettings';
import { ensureNativeBridgePolyfill, useEntitlements } from './useEntitlements';

export const COURSE_VALIDATED_EVENT = 'vtc-course-validated';

export function isPendingDecision(decision?: string | null): boolean {
  if (!decision) return true;
  const norm = decision.trim().toLowerCase().replace(/_/g, ' ');
  return norm === 'en attente' || norm === '';
}

export function isOcrFinishedWithOffer(row: CourseAnalyse): boolean {
  const statut = (row.ocr_statut || '').trim().toLowerCase().replace(/_/g, ' ');
  if (!statut || statut === 'en attente') return false;
  if (statut.includes('erreur') || statut.includes('error') || statut.includes('ignore')) {
    return false;
  }
  const hasPrice = Number(row.prix_annonce || 0) > 0;
  const hasDist =
    Number(row.distance_totale_km || 0) > 0 || Number(row.distance_course_km || 0) > 0;
  const hasHourly = Number(row.euro_heure_previsionnel || 0) > 0;
  return hasPrice || hasDist || hasHourly;
}

interface ScanFileOptions {
  autoBackground?: boolean;
}

interface AutoOcrBubbleContextValue {
  pendingOffers: CourseAnalyse[];
  activeOffer: CourseAnalyse | null;
  isBubbleMinimized: boolean;
  setBubbleMinimized: (minimized: boolean) => void;
  showOfferInBubble: (offer: CourseAnalyse) => void;
  dismissActiveOffer: (offerId: string) => void;
  isNativeBubbleSupported: boolean;
  isScreenScanSupported: boolean;
  isScreenScanning: boolean;
  isAnalyzingFrame: boolean;
  scanStatusText: string | null;
  scanError: string | null;
  scansCount: number;
  lastScanAt: string | null;
  decisionSaving: boolean;
  startScreenScan: () => Promise<void>;
  stopScreenScan: () => void;
  triggerManualScreenCapture: () => Promise<void>;
  openQuickFileScan: () => void;
  clearScanError: () => void;
  scanFile: (file: File, options?: ScanFileOptions) => Promise<CourseAnalyse | null>;
  acceptOffer: (offer: CourseAnalyse) => Promise<boolean>;
  refuseOffer: (offer: CourseAnalyse) => Promise<boolean>;
  refreshPendingOffers: () => Promise<void>;
}

const AutoOcrBubbleContext = createContext<AutoOcrBubbleContextValue | null>(null);

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      if (commaIdx >= 0) {
        resolve(res.slice(commaIdx + 1));
      } else {
        reject(new Error('Impossible de lire la capture.'));
      }
    };
    reader.onerror = () => reject(new Error('Impossible de lire la capture.'));
    reader.readAsDataURL(file);
  });
}

async function convertFileToJpegFile(file: File): Promise<File> {
  if (file.type === 'image/jpeg' && file.size > 0 && file.size <= 3 * 1024 * 1024) {
    return new File([file], `${Date.now()}.jpg`, { type: 'image/jpeg' });
  }
  const loadImageViaTag = (srcFile: File): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(srcFile);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Format image illisible'));
      };
      img.src = objectUrl;
    });

  let width = 0;
  let height = 0;
  let drawable: ImageBitmap | HTMLImageElement | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawable = bitmap;
    }
  } catch {
    drawable = null;
  }

  if (!drawable) {
    try {
      const img = await loadImageViaTag(file);
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawable = img;
    } catch {
      if (file.type === 'image/jpeg' && file.size > 0) {
        return new File([file], `${Date.now()}.jpg`, { type: 'image/jpeg' });
      }
      throw new Error("Impossible de convertir la capture en format JPG.");
    }
  }

  const maxDim = 1600;
  const scale = width > maxDim || height > maxDim ? Math.min(maxDim / width, maxDim / height) : 1;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if ('close' in drawable && typeof drawable.close === 'function') {
      drawable.close();
    }
    throw new Error("Contexte graphique indisponible pour la conversion JPG.");
  }

  // White backdrop ensures transparent PNGs render cleanly as JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);

  if ('close' in drawable && typeof drawable.close === 'function') {
    drawable.close();
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.9)
  );

  if (!blob) {
    throw new Error("Échec de la conversion de la capture en JPG.");
  }

  return new File([blob], `${Date.now()}.jpg`, { type: 'image/jpeg' });
}

export const AutoOcrBubbleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, session } = useAuth();
  const { settings } = useDriverSettings();
  const {
    isFeatureUnlocked,
    getOcrQuotaStatus,
    consumeOcrQuota,
    syncOcrQuotaFromServer,
    openPaywall,
  } = useEntitlements();

  const [pendingOffers, setPendingOffers] = useState<CourseAnalyse[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [isBubbleMinimized, setBubbleMinimized] = useState(false);

  const [isScreenScanning, setIsScreenScanning] = useState(false);
  const [isAnalyzingFrame, setIsAnalyzingFrame] = useState(false);
  const [scanStatusText, setScanStatusText] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scansCount, setScansCount] = useState(0);
  const [lastScanAt, setLastScanAt] = useState<string | null>(null);
  const [decisionSaving, setDecisionSaving] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureIntervalRef = useRef<number | null>(null);
  const prevHashRef = useRef<Uint8Array | null>(null);
  const lastCaptureMsRef = useRef<number>(0);
  const analyzingRef = useRef<boolean>(false);
  const lastScanErrorRef = useRef<string | null>(null);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const [nativeBubbleAvailable, setNativeBubbleAvailable] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    ensureNativeBridgePolyfill();
    return Boolean(
      window.VtcPilotNative?.startFloatingBubble || window.AndroidBridge?.startFloatingBubble
    );
  });

  useEffect(() => {
    const syncNative = () => {
      if (typeof window === 'undefined') return;
      ensureNativeBridgePolyfill();
      if (window.VtcPilotNative?.startFloatingBubble || window.AndroidBridge?.startFloatingBubble) {
        setNativeBubbleAvailable(true);
      }
    };
    syncNative();
    const t1 = window.setTimeout(syncNative, 250);
    const t2 = window.setTimeout(syncNative, 1000);
    window.addEventListener('vtc-native-bridge-ready', syncNative);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('vtc-native-bridge-ready', syncNative);
    };
  }, []);

  const isScreenScanSupported =
    nativeBubbleAvailable ||
    (typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices !== 'undefined' &&
      typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const upsertPendingOffer = useCallback((row: CourseAnalyse, forceOpen = true) => {
    setPendingOffers((prev) => {
      const idx = prev.findIndex((item) => item.id === row.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = row;
        return next;
      }
      return [row, ...prev];
    });
    if (forceOpen) {
      setDismissedIds((prev) => prev.filter((id) => id !== row.id));
      setBubbleMinimized(false);
    }
  }, []);

  const removePendingOffer = useCallback((offerId: string) => {
    setPendingOffers((prev) => prev.filter((item) => item.id !== offerId));
  }, []);

  const refreshPendingOffers = useCallback(async () => {
    if (!user) {
      setPendingOffers([]);
      return;
    }

    const { data } = await supabase
      .from('course_analyse')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(25);

    if (data) {
      const rows = (data as CourseAnalyse[]).filter(
        (r) => isPendingDecision(r.decision_chauffeur) && isOcrFinishedWithOffer(r)
      );
      setPendingOffers(rows);
    }
  }, [user]);

  useEffect(() => {
    refreshPendingOffers();
  }, [refreshPendingOffers]);

  // Global Supabase Realtime listener for public.course_analyse
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`course-analyse-live-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'course_analyse',
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldRow = payload.old as Partial<CourseAnalyse> | null;
            if (oldRow?.id) removePendingOffer(oldRow.id);
            return;
          }

          const row = payload.new as CourseAnalyse | null;
          if (!row?.id) return;

          if (!isPendingDecision(row.decision_chauffeur)) {
            removePendingOffer(row.id);
            return;
          }

          if (isOcrFinishedWithOffer(row)) {
            upsertPendingOffer(row, isFeatureUnlocked('ocr_bulle'));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, removePendingOffer, upsertPendingOffer, isFeatureUnlocked]);

  const scanFile = useCallback(
    async (file: File, options?: ScanFileOptions): Promise<CourseAnalyse | null> => {
      if (!user) return null;
      const autoBackground = Boolean(options?.autoBackground);
      if (!isFeatureUnlocked('ocr_bulle')) {
        if (!autoBackground) {
          openPaywall('ocr_bulle');
        }
        return null;
      }

      const ocrQuota = getOcrQuotaStatus('ocr_bulle');
      if (ocrQuota.exhausted) {
        const msg = `Quota quotidien atteint (${ocrQuota.used}/${ocrQuota.limit} scans OCR aujourd’hui). Revenez demain ou passez en PRO pour des scans illimités.`;
        setScanError(msg);
        setScanStatusText(null);
        if (!autoBackground) {
          openPaywall('ocr_bulle');
        }
        return null;
      }

      analyzingRef.current = true;
      lastScanErrorRef.current = null;
      setIsAnalyzingFrame(true);
      if (!autoBackground) {
        setScanError(null);
      }
      setScanStatusText(
        autoBackground ? 'Analyse automatique de l’écran en cours...' : 'Analyse OCR en cours...'
      );

      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const activeUserId = sessionData.session?.user?.id || user.id;
        if (!sessionData.session) {
          throw new Error('Session expirée — veuillez vous reconnecter.');
        }

        const jpegFile = await convertFileToJpegFile(file);
        const imageBase64 = await fileToBase64(jpegFile);
        const ocrJobId = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
        const nowIso = new Date().toISOString();

        const { offer, quota } = await invokeServerAnalyseCourse({
          imageBase64,
          mimeType: jpegFile.type || 'image/jpeg',
          accessToken: sessionData.session.access_token || session?.access_token,
        });

        if (quota && !quota.unlimited && typeof quota.used === 'number') {
          syncOcrQuotaFromServer('ocr_bulle', quota.used, quota.date);
        } else {
          consumeOcrQuota('ocr_bulle');
        }

        setScansCount((c) => c + 1);
        setLastScanAt(nowIso);

        if (!offer.isRideOffer) {
          if (autoBackground) {
            setScanStatusText('Veille active — aucune nouvelle course détectée.');
          } else {
            const msg = 'Aucune donnée de course détectée sur cette image.';
            lastScanErrorRef.current = msg;
            setScanStatusText(null);
            setScanError(msg);
          }
          return null;
        }

        const insertPayload = {
          user_id: activeUserId,
          ocr_statut: 'TERMINEE',
          decision_chauffeur: 'EN ATTENTE',
          plateforme: offer.plateforme || 'Uber',
          date_capture: nowIso,
          ocr_job_id: ocrJobId,
          prix_annonce: offer.prixAnnonce,
          distance_approche_km: offer.distanceApprocheKm,
          distance_course_km: offer.distanceCourseKm,
          distance_totale_km: offer.distanceTotaleKm,
          temps_approche_min: offer.tempsApprocheMin,
          temps_course_min: offer.tempsCourseMin,
          temps_total_min: offer.tempsTotalMin,
          euro_km_previsionnel: offer.euroKmPrevisionnel,
          euro_heure_previsionnel: offer.euroHeurePrevisionnel,
          score_approche_pct: offer.scoreApprochePct,
          adresse_depart: offer.adresseDepart,
          adresse_arrivee: offer.adresseArrivee,
          ville_arrivee: offer.villeArrivee,
          cp_arrivee: offer.cpArrivee,
        };

        const { data: insertedRow } = await supabase
          .from('course_analyse')
          .insert(insertPayload)
          .select()
          .single();

        const finalRow: CourseAnalyse = insertedRow
          ? (insertedRow as CourseAnalyse)
          : {
              id: ocrJobId,
              user_id: activeUserId,
              ocr_statut: 'TERMINEE',
              decision_chauffeur: 'EN ATTENTE',
              plateforme: offer.plateforme || 'Uber',
              date_capture: nowIso,
              ocr_job_id: ocrJobId,
              prix_annonce: offer.prixAnnonce,
              distance_approche_km: offer.distanceApprocheKm,
              distance_course_km: offer.distanceCourseKm,
              distance_totale_km: offer.distanceTotaleKm,
              temps_approche_min: offer.tempsApprocheMin,
              temps_course_min: offer.tempsCourseMin,
              temps_total_min: offer.tempsTotalMin,
              euro_km_previsionnel: offer.euroKmPrevisionnel,
              euro_heure_previsionnel: offer.euroHeurePrevisionnel,
              score_approche_pct: offer.scoreApprochePct,
              score_approche_pct_calc: offer.scoreApprochePct,
              adresse_depart: offer.adresseDepart,
              adresse_arrivee: offer.adresseArrivee,
              ville_arrivee: offer.villeArrivee,
              cp_arrivee: offer.cpArrivee,
              created_at: nowIso,
            };

        upsertPendingOffer(finalRow, true);
        setScanStatusText('Course détectée — en attente de validation.');
        window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
        return finalRow;
      } catch (err) {
        const typedErr = err as Error & { status?: number; quota?: { used?: number; date?: string; unlimited?: boolean } };
        if (typedErr.quota && !typedErr.quota.unlimited && typeof typedErr.quota.used === 'number') {
          syncOcrQuotaFromServer('ocr_bulle', typedErr.quota.used, typedErr.quota.date);
        }
        const message = typedErr instanceof Error ? typedErr.message : 'Erreur lors du scan OCR';
        lastScanErrorRef.current = message;
        if (!autoBackground) {
          setScanError(message);
        }
        setScanStatusText(null);
        if (typedErr.status === 429) {
          openPaywall('ocr_bulle');
        }
        return null;
      } finally {
        analyzingRef.current = false;
        setIsAnalyzingFrame(false);
      }
    },
    [
      user,
      session?.access_token,
      upsertPendingOffer,
      isFeatureUnlocked,
      getOcrQuotaStatus,
      consumeOcrQuota,
      syncOcrQuotaFromServer,
      openPaywall,
    ]
  );

  const captureVideoFrameAsFile = useCallback(async (): Promise<{
    file: File;
    hash: Uint8Array;
  } | null> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    // 16x16 tiny canvas for perceptual frame difference check
    const hashCanvas = document.createElement('canvas');
    hashCanvas.width = 16;
    hashCanvas.height = 16;
    const hashCtx = hashCanvas.getContext('2d');
    if (!hashCtx) return null;
    hashCtx.drawImage(video, 0, 0, 16, 16);
    const imgData = hashCtx.getImageData(0, 0, 16, 16).data;
    const hash = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      const idx = i * 4;
      hash[i] = Math.round(
        0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2]
      );
    }

    const targetWidth = Math.min(1280, video.videoWidth);
    const targetHeight = Math.round((video.videoHeight / video.videoWidth) * targetWidth);
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = targetWidth;
    fullCanvas.height = targetHeight;
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return null;
    fullCtx.drawImage(video, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      fullCanvas.toBlob(resolve, 'image/jpeg', 0.86)
    );
    if (!blob) return null;

    const file = new File([blob], `screen_${Date.now()}.jpg`, { type: 'image/jpeg' });
    return { file, hash };
  }, []);

  const stopScreenScan = useCallback(() => {
    if (captureIntervalRef.current) {
      window.clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
    if (typeof window !== 'undefined' && window.VtcPilotNative?.stopFloatingBubble) {
      try {
        void window.VtcPilotNative.stopFloatingBubble();
      } catch {
        // Ignore native bridge cleanup error
      }
    }
    prevHashRef.current = null;
    setIsScreenScanning(false);
    setScanStatusText(null);
  }, []);

  useEffect(() => {
    return () => {
      stopScreenScan();
    };
  }, [stopScreenScan]);

  useEffect(() => {
    if (!user) {
      stopScreenScan();
      setDismissedIds([]);
      setBubbleMinimized(false);
      setScanError(null);
      setScanStatusText(null);
      setScansCount(0);
      setLastScanAt(null);
    }
  }, [user, stopScreenScan]);

  const startScreenScan = useCallback(async () => {
    if (!isFeatureUnlocked('ocr_bulle')) {
      openPaywall('ocr_bulle');
      return;
    }

    ensureNativeBridgePolyfill();
    if (typeof window !== 'undefined' && window.VtcPilotNative?.startFloatingBubble) {
      setScanError(null);
      try {
        const started = await window.VtcPilotNative.startFloatingBubble();
        if (started) {
          setIsScreenScanning(true);
          setScanStatusText(
            'Bulle flottante active — basculez sur Uber, Bolt ou Heetch et touchez la bulle pour analyser une course.'
          );
        } else {
          setScanError(
            "Autorisez l’affichage par-dessus d’autres applications et la capture d’écran pour activer la bulle."
          );
        }
      } catch {
        setScanError('Impossible de démarrer la bulle flottante Android.');
      }
      return;
    }

    if (!isScreenScanSupported) {
      setScanError(
        "La lecture automatique d'écran n'est pas prise en charge sur ce navigateur mobile. Partagez ou importez une capture pour déclencher la bulle."
      );
      return;
    }

    setScanError(null);
    stopScreenScan();

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 2, max: 5 },
        },
        audio: false,
      });

      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();

      streamRef.current = stream;
      videoRef.current = video;
      prevHashRef.current = null;
      lastCaptureMsRef.current = 0;
      setIsScreenScanning(true);
      setScanStatusText('Veille écran active — en attente d’une course Uber / Bolt...');

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopScreenScan();
        });
      }

      captureIntervalRef.current = window.setInterval(async () => {
        if (analyzingRef.current) return;
        const now = Date.now();
        if (now - lastCaptureMsRef.current < 6500) return;

        const captured = await captureVideoFrameAsFile();
        if (!captured) return;

        let shouldAnalyze = false;
        if (!prevHashRef.current) {
          shouldAnalyze = true;
        } else {
          let totalDiff = 0;
          for (let i = 0; i < 256; i += 1) {
            totalDiff += Math.abs(captured.hash[i] - prevHashRef.current[i]);
          }
          const meanDiff = totalDiff / 256;
          if (meanDiff >= 7.5) {
            shouldAnalyze = true;
          }
        }

        if (shouldAnalyze) {
          prevHashRef.current = captured.hash;
          lastCaptureMsRef.current = now;
          await scanFile(captured.file, { autoBackground: true });
        }
      }, 3000);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? "Partage d'écran annulé."
          : "Impossible de démarrer la lecture d'écran.";
      setScanError(msg);
      stopScreenScan();
    }
  }, [captureVideoFrameAsFile, isScreenScanSupported, scanFile, stopScreenScan, isFeatureUnlocked, openPaywall]);

  const triggerManualScreenCapture = useCallback(async () => {
    if (!streamRef.current) {
      await startScreenScan();
      return;
    }
    if (analyzingRef.current) return;
    const captured = await captureVideoFrameAsFile();
    if (!captured) {
      setScanError("Flux vidéo indisponible pour la capture.");
      return;
    }
    prevHashRef.current = captured.hash;
    lastCaptureMsRef.current = Date.now();
    await scanFile(captured.file, { autoBackground: false });
  }, [captureVideoFrameAsFile, scanFile, startScreenScan]);

  // Global screenshot paste shortcut (Ctrl+V anywhere when signed in)
  useEffect(() => {
    if (!user) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const file = new File([blob], `clipboard_${Date.now()}.png`, { type: item.type });
            void scanFile(file, { autoBackground: false });
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [user, scanFile]);

  // Consume screenshots shared via Android PWA Share Target
  useEffect(() => {
    if (!user || typeof caches === 'undefined') return;
    let cancelled = false;

    const checkSharedImage = async () => {
      try {
        const cache = await caches.open('vtc-shared-image-v1');
        const matched = await cache.match('/_shared_offer_image');
        if (!matched || cancelled) return;

        const blob = await matched.blob();
        const encodedName = matched.headers.get('X-Shared-Filename') || 'shared_offer.jpg';
        const fileName = decodeURIComponent(encodedName);
        await cache.delete('/_shared_offer_image');

        if (window.location.search.includes('shared=1')) {
          window.history.replaceState({}, '', window.location.pathname);
        }

        if (!cancelled && blob.size > 0) {
          const file = new File([blob], fileName, {
            type: blob.type || 'image/jpeg',
          });
          await scanFile(file, { autoBackground: false });
        }
      } catch {
        // Ignore cache access errors
      }
    };

    void checkSharedImage();
    return () => {
      cancelled = true;
    };
  }, [user, scanFile]);

  const openQuickFileScan = useCallback(() => {
    if (!isFeatureUnlocked('ocr_bulle')) {
      openPaywall('ocr_bulle');
      return;
    }
    quickFileInputRef.current?.click();
  }, [isFeatureUnlocked, openPaywall]);

  const clearScanError = useCallback(() => {
    setScanError(null);
  }, []);

  const acceptOffer = useCallback(
    async (offer: CourseAnalyse): Promise<boolean> => {
      if (!user) return false;
      setDecisionSaving(true);
      setScanError(null);
      try {
        const nowIso = new Date().toISOString();
        const { error: updErr } = await supabase
          .from('course_analyse')
          .update({
            decision_chauffeur: 'ACCEPTEE',
            decision_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', offer.id)
          .eq('user_id', user.id);

        if (updErr) throw updErr;

        const { data: existingCourse } = await supabase
          .from('courses')
          .select('id')
          .eq('user_id', user.id)
          .eq('course_analyse_id', offer.id)
          .maybeSingle();

        if (!existingCourse) {
          const totalMin =
            Number(offer.temps_total_min || 0) ||
            Number(offer.temps_approche_min || 0) + Number(offer.temps_course_min || 0);
          const totalKm =
            Number(offer.distance_totale_km || 0) ||
            Number(offer.distance_approche_km || 0) + Number(offer.distance_course_km || 0);

          const { error: insErr } = await supabase.from('courses').insert({
            user_id: user.id,
            date_course: offer.date_capture || offer.created_at || nowIso,
            ca_brut: Number(offer.prix_annonce || 0),
            heures: totalMin,
            kilometres: totalKm,
            prix_carburant: settings.prixCarburant,
            consommation: settings.consommation,
            plateforme: offer.plateforme || 'Uber',
            adresse_depart: offer.adresse_depart || null,
            adresse_arrivee: offer.adresse_arrivee || null,
            course_analyse_id: offer.id,
          });
          if (insErr) throw insErr;
        }

        removePendingOffer(offer.id);
        setScanStatusText('Course acceptée et ajoutée à vos chiffres.');
        window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
        return true;
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Erreur lors de la validation');
        return false;
      } finally {
        setDecisionSaving(false);
      }
    },
    [user, settings.prixCarburant, settings.consommation, removePendingOffer]
  );

  const refuseOffer = useCallback(
    async (offer: CourseAnalyse): Promise<boolean> => {
      if (!user) return false;
      setDecisionSaving(true);
      setScanError(null);
      try {
        const nowIso = new Date().toISOString();
        const { error: updErr } = await supabase
          .from('course_analyse')
          .update({
            decision_chauffeur: 'REFUSEE',
            decision_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', offer.id)
          .eq('user_id', user.id);

        if (updErr) throw updErr;

        removePendingOffer(offer.id);
        setScanStatusText('Course refusée — non comptabilisée.');
        window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
        return true;
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Erreur lors du refus');
        return false;
      } finally {
        setDecisionSaving(false);
      }
    },
    [user, removePendingOffer]
  );

  const dismissActiveOffer = useCallback((offerId: string) => {
    setDismissedIds((prev) => (prev.includes(offerId) ? prev : [...prev, offerId]));
  }, []);

  const showOfferInBubble = useCallback(
    (offer: CourseAnalyse) => {
      setPendingOffers((prev) => [offer, ...prev.filter((item) => item.id !== offer.id)]);
      setDismissedIds((prev) => prev.filter((id) => id !== offer.id));
      setBubbleMinimized(false);
    },
    []
  );

  const visiblePending = useMemo(
    () => pendingOffers.filter((item) => !dismissedIds.includes(item.id)),
    [pendingOffers, dismissedIds]
  );

  const activeOffer = visiblePending[0] || null;

  const formatOfferForNativeBubble = useCallback(
    (offer: CourseAnalyse) => {
      const prix = Number(offer.prix_annonce || 0);
      const distTotal =
        Number(offer.distance_totale_km || 0) ||
        Number(offer.distance_approche_km || 0) + Number(offer.distance_course_km || 0);
      const tempsTotal =
        Number(offer.temps_total_min || 0) ||
        Number(offer.temps_approche_min || 0) + Number(offer.temps_course_min || 0);

      const euroKm =
        offer.euro_km_previsionnel != null && Number(offer.euro_km_previsionnel) > 0
          ? Number(offer.euro_km_previsionnel)
          : distTotal > 0
            ? prix / distTotal
            : 0;

      const euroHeure =
        offer.euro_heure_previsionnel != null && Number(offer.euro_heure_previsionnel) > 0
          ? Number(offer.euro_heure_previsionnel)
          : tempsTotal > 0
            ? prix / (tempsTotal / 60)
            : 0;

      const approachPct =
        offer.score_approche_pct_calc != null
          ? Number(offer.score_approche_pct_calc)
          : offer.score_approche_pct != null
            ? Number(offer.score_approche_pct)
            : distTotal > 0 && offer.distance_approche_km != null
              ? (Number(offer.distance_approche_km) / distTotal) * 100
              : 0;

      const kmTier = getKmTier(euroKm, settings);
      const hourlyTier = getHourlyTier(euroHeure, settings);
      const approachTier = getApproachTier(approachPct);
      const noteInfo = computeRideAverageNote({
        approachPct,
        hourlyRate: euroHeure,
        kmRate: euroKm,
        settings,
      });
      const traffic = evaluateTrafficRisk({
        platformMin: tempsTotal,
        realMin: offer.google_temps_min,
        prix,
        settings,
      });

      const globalTier =
        noteInfo.note !== null
          ? noteInfo.tier
          : kmTier === 'rouge' || hourlyTier === 'rouge'
            ? 'rouge'
            : kmTier === 'vert' && hourlyTier === 'vert'
              ? 'vert'
              : 'jaune';

      const destText =
        [offer.ville_arrivee, offer.cp_arrivee].filter(Boolean).join(' ') ||
        offer.adresse_arrivee ||
        offer.adresse_depart ||
        '';

      return {
        id: offer.id,
        platform: offer.plateforme || 'VTC',
        price: Math.round(prix * 100) / 100,
        distKm: Math.round(distTotal * 10) / 10,
        timeMin: Math.round(tempsTotal),
        approachKm: Math.round(Number(offer.distance_approche_km || 0) * 10) / 10,
        courseKm: Math.round(Number(offer.distance_course_km || 0) * 10) / 10,
        approachMin: Math.round(Number(offer.temps_approche_min || 0)),
        courseMin: Math.round(Number(offer.temps_course_min || 0)),
        euroKm: Math.round(euroKm * 100) / 100,
        euroHour: Math.round(euroHeure),
        approachPct: Math.round(approachPct),
        note: noteInfo.note,
        tier: globalTier,
        kmTier,
        hourlyTier,
        approachTier,
        trafficLabel:
          traffic.level === 'bouchons_forts'
            ? 'Bouchons forts'
            : traffic.level === 'bouchons_moderes'
              ? 'Risque bouchons'
              : traffic.hasComparison
                ? 'Trafic fluide'
                : '',
        destination: destText,
      };
    },
    [settings]
  );

  // Sync active offer to Android Floating Bubble overlay
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (activeOffer && window.VtcPilotNative?.updateFloatingBubbleOffer) {
      try {
        window.VtcPilotNative.updateFloatingBubbleOffer(
          JSON.stringify(formatOfferForNativeBubble(activeOffer))
        );
      } catch {
        // Ignore bridge serialization errors
      }
    } else if (!activeOffer && window.VtcPilotNative?.clearFloatingBubbleOffer) {
      try {
        window.VtcPilotNative.clearFloatingBubbleOffer();
      } catch {
        // Ignore bridge cleanup errors
      }
    }
  }, [activeOffer, formatOfferForNativeBubble]);

  // Receive Android screen capture or ACTION_SEND shared screenshot
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      __vtcReceiveAndroidCapture?: (base64Data: string, mimeType?: string) => Promise<void>;
      __vtcBubbleDecision?: (offerId: string, decision: string) => Promise<void>;
    };

    w.__vtcReceiveAndroidCapture = async (base64Data: string, mimeType = 'image/jpeg') => {
      ensureNativeBridgePolyfill();
      if (!base64Data) {
        window.VtcPilotNative?.showFloatingBubbleMessage?.('Capture vide');
        return;
      }
      if (!user) {
        window.VtcPilotNative?.showFloatingBubbleMessage?.('Connectez-vous');
        return;
      }
      if (!isFeatureUnlocked('ocr_bulle')) {
        window.VtcPilotNative?.showFloatingBubbleMessage?.('Débloquez OCR');
        openPaywall('ocr_bulle');
        return;
      }
      if (getOcrQuotaStatus('ocr_bulle').exhausted) {
        window.VtcPilotNative?.showFloatingBubbleMessage?.('Quota OCR atteint');
        openPaywall('ocr_bulle');
        return;
      }
      try {
        const clean = base64Data.replace(/^data:[^;]+;base64,/, '');
        const binaryStr = atob(clean);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i += 1) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: mimeType || 'image/jpeg' });
        const file = new File([blob], `android_capture_${Date.now()}.jpg`, {
          type: mimeType || 'image/jpeg',
        });
        const analyzed = await scanFile(file, { autoBackground: false });
        if (analyzed && isOcrFinishedWithOffer(analyzed) && window.VtcPilotNative?.updateFloatingBubbleOffer) {
          window.VtcPilotNative.updateFloatingBubbleOffer(
            JSON.stringify(formatOfferForNativeBubble(analyzed))
          );
        } else {
          const errMsg = lastScanErrorRef.current || '';
          const shortMsg = errMsg.toLowerCase().includes('aucune donnée')
            ? 'Aucune course lue'
            : errMsg.toLowerCase().includes('quota')
              ? 'Quota atteint'
              : 'Erreur OCR / réseau';
          window.VtcPilotNative?.showFloatingBubbleMessage?.(shortMsg);
        }
      } catch {
        window.VtcPilotNative?.showFloatingBubbleMessage?.('Erreur lecture OCR');
      }
    };

    w.__vtcBubbleDecision = async (offerId: string, decision: string) => {
      if (!user || !offerId) return;
      const found = pendingOffers.find((o) => o.id === offerId) || activeOffer;
      if (!found) return;
      if (decision === 'ACCEPTEE') {
        await acceptOffer(found);
      } else {
        await refuseOffer(found);
      }
      window.VtcPilotNative?.clearFloatingBubbleOffer?.();
    };

    return () => {
      delete w.__vtcReceiveAndroidCapture;
      delete w.__vtcBubbleDecision;
    };
  }, [
    user,
    scanFile,
    pendingOffers,
    activeOffer,
    acceptOffer,
    refuseOffer,
    formatOfferForNativeBubble,
    isFeatureUnlocked,
    getOcrQuotaStatus,
    openPaywall,
  ]);

  return (
    <AutoOcrBubbleContext.Provider
      value={{
        pendingOffers,
        activeOffer,
        isBubbleMinimized,
        setBubbleMinimized,
        showOfferInBubble,
        dismissActiveOffer,
        isNativeBubbleSupported: nativeBubbleAvailable,
        isScreenScanSupported,
        isScreenScanning,
        isAnalyzingFrame,
        scanStatusText,
        scanError,
        scansCount,
        lastScanAt,
        decisionSaving,
        startScreenScan,
        stopScreenScan,
        triggerManualScreenCapture,
        openQuickFileScan,
        clearScanError,
        scanFile,
        acceptOffer,
        refuseOffer,
        refreshPendingOffers,
      }}
    >
      <input
        ref={quickFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void scanFile(file, { autoBackground: false });
          }
          e.target.value = '';
        }}
      />
      {children}
    </AutoOcrBubbleContext.Provider>
  );
};

export function useAutoOcrBubble() {
  const ctx = useContext(AutoOcrBubbleContext);
  if (!ctx) {
    throw new Error('useAutoOcrBubble must be used inside AutoOcrBubbleProvider');
  }
  return ctx;
}
