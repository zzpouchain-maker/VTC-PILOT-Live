import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Car,
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Fuel,
  Layers,
  LayoutDashboard,
  MapPin,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { getUrssafRatePct, useDriverSettings } from '../hooks/useDriverSettings';
import { formatNumber } from '../lib/format';
import { AppTab, FiscalStatus } from '../types/vtc';

interface OnboardingModalProps {
  onComplete: (targetTab?: AppTab) => void;
}

type PermState = 'unknown' | 'prompt' | 'granted' | 'denied';

const FISCAL_OPTIONS: FiscalStatus[] = [
  'Auto Entrepreneur',
  'Micro-entreprise',
  'EURL (IS)',
  'EURL (IR)',
  'SASU (IS)',
  'Entreprise Individuelle',
  'Autre',
];

const OVERVIEW_ITEMS = [
  {
    icon: Camera,
    accent: 'text-cyan-400 bg-cyan-500/15 border-cyan-500/30',
    title: 'Scan OCR & Bulle',
    desc: 'Évalue chaque offre Uber, Bolt ou Heetch (€/km, €/h, approche et risque bouchons).',
  },
  {
    icon: Fuel,
    accent: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
    title: 'Carburant & Factures',
    desc: 'Scannez tickets pompe, garage, péage ou parking pour mettre à jour conso et compteur.',
  },
  {
    icon: Car,
    accent: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
    title: 'Courses & Import CSV',
    desc: 'Ajoutez vos courses manuellement ou importez directement vos relevés hebdomadaires.',
  },
  {
    icon: LayoutDashboard,
    accent: 'text-violet-400 bg-violet-500/15 border-violet-500/30',
    title: 'Finances, TVA & URSSAF',
    desc: 'Suivez votre revenu net réel, vos seuils annuels et exportez en CSV ou PDF.',
  },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ onComplete }) => {
  const { settings, updateSettings } = useDriverSettings();
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0);
  const [logoError, setLogoError] = useState(false);

  // Local editable snapshot synced to DriverSettings on step completion
  const [seuilVert, setSeuilVert] = useState(String(settings.seuilVert ?? 1.6));
  const [seuilRentabilite, setSeuilRentabilite] = useState(
    String(settings.seuilRentabilite ?? 28)
  );
  const [prixCarburant, setPrixCarburant] = useState(String(settings.prixCarburant ?? 1.82));
  const [consommation, setConsommation] = useState(String(settings.consommation ?? 6.5));
  const [statutFiscal, setStatutFiscal] = useState<FiscalStatus>(settings.statutFiscal);
  const [tvaApplicable, setTvaApplicable] = useState<boolean>(settings.tvaApplicable);

  // Permissions state (real browser queries + native APK bridge when available)
  const [cameraStatus, setCameraStatus] = useState<PermState>('prompt');
  const [locationStatus, setLocationStatus] = useState<PermState>('prompt');
  const [overlayStatus, setOverlayStatus] = useState<PermState>('unknown');
  const [permBusy, setPermBusy] = useState<'camera' | 'location' | 'overlay' | null>(null);
  const [permHelpKey, setPermHelpKey] = useState<'camera' | 'location' | 'overlay' | null>(null);

  const hasNativeOverlayBridge =
    typeof window !== 'undefined' &&
    Boolean(
      window.VtcPilotNative?.openOverlayPermissionSettings ||
        window.VtcPilotNative?.requestPermission
    );

  const refreshPermissionStatuses = useCallback(async () => {
    try {
      if (window.VtcPilotNative?.getPermissionStatus) {
        const nativeStatus = await window.VtcPilotNative.getPermissionStatus();
        if (typeof nativeStatus.camera === 'boolean') {
          setCameraStatus(nativeStatus.camera ? 'granted' : 'prompt');
        }
        if (typeof nativeStatus.location === 'boolean') {
          setLocationStatus(nativeStatus.location ? 'granted' : 'prompt');
        }
        if (typeof nativeStatus.overlay === 'boolean') {
          setOverlayStatus(nativeStatus.overlay ? 'granted' : 'prompt');
        }
        return;
      }
    } catch {
      // Fall back to standard Web Permissions API
    }

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      try {
        const cam = await navigator.permissions.query({ name: 'camera' as PermissionName });
        setCameraStatus(cam.state as PermState);
      } catch {
        // Browser does not support camera permission query
      }
      try {
        const geo = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        setLocationStatus(geo.state as PermState);
      } catch {
        // Browser does not support geolocation permission query
      }
    }
  }, []);

  useEffect(() => {
    if (step !== 2) return;
    void refreshPermissionStatuses();
    const onFocus = () => {
      void refreshPermissionStatuses();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [step, refreshPermissionStatuses]);

  const handleRequestCamera = async () => {
    setPermBusy('camera');
    setPermHelpKey(null);
    try {
      if (window.VtcPilotNative?.requestPermission) {
        const ok = await window.VtcPilotNative.requestPermission('camera');
        setCameraStatus(ok ? 'granted' : 'denied');
        if (!ok) setPermHelpKey('camera');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermHelpKey('camera');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((t) => t.stop());
      setCameraStatus('granted');
    } catch {
      setCameraStatus('denied');
      setPermHelpKey('camera');
    } finally {
      setPermBusy(null);
    }
  };

  const handleRequestLocation = async () => {
    setPermBusy('location');
    setPermHelpKey(null);
    try {
      if (window.VtcPilotNative?.requestPermission) {
        const ok = await window.VtcPilotNative.requestPermission('location');
        setLocationStatus(ok ? 'granted' : 'denied');
        if (!ok) setPermHelpKey('location');
        return;
      }
      if (!navigator.geolocation) {
        setPermHelpKey('location');
        return;
      }
      await new Promise<void>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve(),
          (err) => reject(err),
          { timeout: 10000, maximumAge: 60000 }
        );
      });
      setLocationStatus('granted');
    } catch {
      setLocationStatus('denied');
      setPermHelpKey('location');
    } finally {
      setPermBusy(null);
    }
  };

  const handleRequestOverlay = async () => {
    setPermBusy('overlay');
    setPermHelpKey(null);
    try {
      if (window.VtcPilotNative?.openOverlayPermissionSettings) {
        await window.VtcPilotNative.openOverlayPermissionSettings();
        window.setTimeout(() => void refreshPermissionStatuses(), 800);
        return;
      }
      if (window.VtcPilotNative?.requestPermission) {
        const ok = await window.VtcPilotNative.requestPermission('overlay');
        setOverlayStatus(ok ? 'granted' : 'prompt');
        if (!ok) setPermHelpKey('overlay');
        return;
      }
      // Browser/PWA cannot open Android system overlay settings directly
      setPermHelpKey('overlay');
    } catch {
      setPermHelpKey('overlay');
    } finally {
      setPermBusy(null);
    }
  };

  const handleOpenNativeAppSettings = async () => {
    if (window.VtcPilotNative?.openAppSettings) {
      await window.VtcPilotNative.openAppSettings();
    }
  };

  const saveQuickSettings = () => {
    const parsedVert = Math.max(0.2, parseFloat(seuilVert) || 1.6);
    const parsedHeure = Math.max(5, parseFloat(seuilRentabilite) || 28);
    const parsedCarbu = Math.max(0.5, parseFloat(prixCarburant) || 1.82);
    const parsedConso = Math.max(0, parseFloat(consommation) || 0);
    const nextUrssaf = getUrssafRatePct(statutFiscal, settings.acre, settings.tauxCotisationSociete);

    updateSettings({
      seuilVert: parsedVert,
      seuilRouge: Math.min(settings.seuilRouge, Math.max(0.2, parsedVert * 0.65)),
      seuilRentabilite: parsedHeure,
      prixCarburant: parsedCarbu,
      consommation: parsedConso,
      statutFiscal,
      tvaApplicable,
      tauxCotisationSociete: nextUrssaf,
    });
  };

  const handleNextFromStep1 = () => {
    saveQuickSettings();
    setStep(2);
  };

  const handleFinish = (targetTab?: AppTab) => {
    if (step === 1) {
      saveQuickSettings();
    }
    onComplete(targetTab);
  };

  const renderPermBadge = (status: PermState) => {
    if (status === 'granted') {
      return (
        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          <Check className="h-3 w-3" />
          Autorisée
        </span>
      );
    }
    if (status === 'denied') {
      return (
        <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
          Bloquée
        </span>
      );
    }
    return (
      <span className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
        À activer
      </span>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guide de démarrage VTC-Profit Live"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="relative w-full max-w-lg max-h-[94vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-700/80 bg-[#0A1324] text-white shadow-2xl shadow-black/80">
        {/* Top bar: brand + progress dots + skip */}
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-[#060C18] overflow-hidden">
              {!logoError ? (
                <img
                  src="/assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png"
                  alt="VTC-Profit Live"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="font-display text-xs font-extrabold text-emerald-400">VP</span>
              )}
            </div>
            <div className="flex items-center gap-1.5" aria-label={`Étape ${step + 1} sur 4`}>
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === step
                      ? 'w-6 bg-cyan-400'
                      : idx < step
                        ? 'w-2.5 bg-emerald-400'
                        : 'w-2.5 bg-slate-700'
                  }`}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleFinish()}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <span>Passer</span>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="px-5 pb-6 space-y-5">
          {step === 0 && (
            <>
              <div className="space-y-1.5">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                  <Sparkles className="h-3.5 w-3.5" />
                  Première connexion
                </p>
                <h2 className="font-display text-xl sm:text-2xl font-bold leading-tight text-white">
                  Bienvenue sur VTC-Profit Live
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Voici en 30 secondes ce que l’application fait pour maximiser votre revenu net sur
                  chaque course.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {OVERVIEW_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="rounded-2xl border border-slate-800/90 bg-[#070E1D] p-3.5 space-y-1.5"
                    >
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border ${item.accent}`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <p className="text-sm font-semibold text-white">{item.title}</p>
                      <p className="text-[11px] leading-relaxed text-slate-400">{item.desc}</p>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-[11px] text-emerald-300">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Vos photos de tickets/factures sont supprimées après analyse et vos relevés CSV
                  sont lus 100 % localement.
                </span>
              </div>

              <button
                type="button"
                onClick={() => setStep(1)}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 transition-colors"
              >
                <span>Régler mon profil (30 s)</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          )}

          {step === 1 && (
            <>
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                  Étape 2 sur 4 · Essentiel
                </p>
                <h2 className="font-display text-xl font-bold text-white">
                  Vos seuils &amp; véhicule
                </h2>
                <p className="text-xs text-slate-400">
                  Ces valeurs rendent vos notes de courses, votre coût carburant et votre net fiables
                  dès la première course.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Seuil vert (€/km)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0.2"
                    value={seuilVert}
                    onChange={(e) => setSeuilVert(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#070E1D] px-3 font-mono-nums text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Objectif (€/h)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="5"
                    value={seuilRentabilite}
                    onChange={(e) => setSeuilRentabilite(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#070E1D] px-3 font-mono-nums text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Carburant (€/L)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.5"
                    value={prixCarburant}
                    onChange={(e) => setPrixCarburant(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#070E1D] px-3 font-mono-nums text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Conso (L/100 km)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={consommation}
                    onChange={(e) => setConsommation(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#070E1D] px-3 font-mono-nums text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Statut fiscal
                  </label>
                  <select
                    value={statutFiscal}
                    onChange={(e) => setStatutFiscal(e.target.value as FiscalStatus)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#070E1D] px-3 text-xs font-medium text-white"
                  >
                    {FISCAL_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">
                    Régime TVA
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-700 bg-[#070E1D] p-1 min-h-[44px]">
                    <button
                      type="button"
                      onClick={() => setTvaApplicable(true)}
                      className={`rounded-lg text-[11px] font-semibold transition-colors ${
                        tvaApplicable
                          ? 'bg-cyan-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Assujetti TVA
                    </button>
                    <button
                      type="button"
                      onClick={() => setTvaApplicable(false)}
                      className={`rounded-lg text-[11px] font-semibold transition-colors ${
                        !tvaApplicable
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Franchise
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate-400">
                Vous pourrez affiner commissions, compteur km, alerte bouchons et ACRE dans{' '}
                <strong className="text-slate-200">Réglages</strong>.
              </p>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep(0)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Retour</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextFromStep1}
                  className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  <span>Enregistrer et continuer</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-400">
                  Étape 3 sur 4 · Autorisations
                </p>
                <h2 className="font-display text-xl font-bold text-white">
                  3 autorisations indispensables
                </h2>
                <p className="text-xs text-slate-400">
                  Activez-les maintenant pour profiter des scans photo, des bons plans autour de
                  vous et de la bulle flottante par-dessus Uber, Bolt ou Heetch.
                </p>
              </div>

              <div className="space-y-2.5">
                {/* 1. Caméra */}
                <div className="rounded-2xl border border-slate-800 bg-[#070E1D] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/15 text-cyan-400">
                        <Camera className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">Caméra</p>
                        <p className="text-[11px] leading-snug text-slate-400">
                          Pour enregistrer vos tickets carburant et factures garage en 1 photo.
                        </p>
                      </div>
                    </div>
                    {renderPermBadge(cameraStatus)}
                  </div>
                  {cameraStatus !== 'granted' && (
                    <button
                      type="button"
                      disabled={permBusy === 'camera'}
                      onClick={() => void handleRequestCamera()}
                      className="w-full min-h-[40px] rounded-xl bg-cyan-500/15 border border-cyan-500/40 px-3 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25 disabled:opacity-60 transition-colors"
                    >
                      {permBusy === 'camera' ? 'Demande en cours...' : 'Autoriser la caméra'}
                    </button>
                  )}
                  {permHelpKey === 'camera' && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 space-y-1.5">
                      <p>
                        Ouvrez les <strong>Paramètres</strong> de votre téléphone →{' '}
                        <strong>Applications</strong> → <strong>VTC-Profit Live</strong> (ou
                        Chrome) → <strong>Autorisations → Appareil photo</strong>.
                      </p>
                      {window.VtcPilotNative?.openAppSettings && (
                        <button
                          type="button"
                          onClick={() => void handleOpenNativeAppSettings()}
                          className="inline-flex items-center gap-1 font-semibold underline text-amber-300"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Ouvrir les paramètres de l’appli</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Localisation */}
                <div className="rounded-2xl border border-slate-800 bg-[#070E1D] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                        <MapPin className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">Localisation</p>
                        <p className="text-[11px] leading-snug text-slate-400">
                          Stations les moins chères et événements / pics de demande autour de vous.
                        </p>
                      </div>
                    </div>
                    {renderPermBadge(locationStatus)}
                  </div>
                  {locationStatus !== 'granted' && (
                    <button
                      type="button"
                      disabled={permBusy === 'location'}
                      onClick={() => void handleRequestLocation()}
                      className="w-full min-h-[40px] rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-60 transition-colors"
                    >
                      {permBusy === 'location'
                        ? 'Demande en cours...'
                        : 'Autoriser la localisation'}
                    </button>
                  )}
                  {permHelpKey === 'location' && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200 space-y-1.5">
                      <p>
                        Ouvrez les <strong>Paramètres</strong> → <strong>Applications</strong> →{' '}
                        <strong>VTC-Profit Live</strong> (ou Chrome) →{' '}
                        <strong>Autorisations → Localisation</strong>.
                      </p>
                      {window.VtcPilotNative?.openAppSettings && (
                        <button
                          type="button"
                          onClick={() => void handleOpenNativeAppSettings()}
                          className="inline-flex items-center gap-1 font-semibold underline text-amber-300"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Ouvrir les paramètres de l’appli</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* 3. Afficher au-dessus des autres applications (APK Android Overlay) */}
                <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-500/10 to-[#070E1D] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/20 text-amber-300">
                        <Layers className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white">
                          Afficher au-dessus des autres apps
                        </p>
                        <p className="text-[11px] leading-snug text-slate-300">
                          Indispensable pour afficher la bulle flottante par-dessus Uber, Bolt ou
                          Heetch.
                        </p>
                      </div>
                    </div>
                    {renderPermBadge(overlayStatus)}
                  </div>
                  {overlayStatus !== 'granted' && (
                    <button
                      type="button"
                      disabled={permBusy === 'overlay'}
                      onClick={() => void handleRequestOverlay()}
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>
                        {hasNativeOverlayBridge
                          ? 'Ouvrir le paramètre Android'
                          : 'Activer (mode APK / guide)'}
                      </span>
                    </button>
                  )}
                  {permHelpKey === 'overlay' && (
                    <div className="rounded-xl border border-slate-700 bg-slate-950/75 p-2.5 text-[11px] text-slate-200 space-y-1">
                      <p className="font-semibold text-amber-300">
                        Dans l’APK Android, ce bouton ouvrira directement le bon écran système.
                      </p>
                      <p className="text-slate-300">
                        Sur version web/navigateur, ce réglage système n’est pas accessible : une
                        fois l’APK installé, activez{' '}
                        <strong>
                          Paramètres → Applications → Accès spécial → Afficher par-dessus d’autres
                          applications → VTC-Profit Live
                        </strong>
                        .
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:bg-slate-800"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Retour</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
                >
                  <span>Continuer</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="space-y-2 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-400">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="font-display text-xl font-bold text-white">
                  Votre profil est prêt !
                </h2>
                <p className="font-mono-nums text-xs text-cyan-300">
                  {formatNumber(settings.seuilVert, 2)} €/km ·{' '}
                  {formatNumber(settings.seuilRentabilite, 0)} €/h ·{' '}
                  {formatNumber(settings.prixCarburant, 2)} €/L ·{' '}
                  {formatNumber(settings.consommation, 1)} L/100 ·{' '}
                  {settings.tvaApplicable ? 'TVA' : 'Franchise'}
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => handleFinish('settings')}
                  className="w-full flex items-center gap-3 rounded-2xl border border-slate-800 bg-[#070E1D] p-3.5 text-left hover:border-cyan-400/50 transition-colors"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
                    <Settings className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white">Compléter mes réglages</p>
                    <p className="text-[11px] text-slate-400">
                      Commissions Uber/Bolt/Heetch, ACRE, alerte bouchons
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" />
                </button>

                <button
                  type="button"
                  onClick={() => handleFinish('courses')}
                  className="w-full flex items-center gap-3 rounded-2xl border border-slate-800 bg-[#070E1D] p-3.5 text-left hover:border-emerald-400/50 transition-colors"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                    <Car className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white">Importer mes courses CSV</p>
                    <p className="text-[11px] text-slate-400">
                      Démarrer immédiatement avec vos relevés existants
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" />
                </button>

                <button
                  type="button"
                  onClick={() => handleFinish('home')}
                  className="w-full flex items-center gap-3 rounded-2xl border border-slate-800 bg-[#070E1D] p-3.5 text-left hover:border-amber-400/50 transition-colors"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                    <Compass className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white">Ouvrir le tableau de bord</p>
                    <p className="text-[11px] text-slate-400">
                      Lancer ma première session de conduite
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleFinish('home')}
                className="w-full min-h-[48px] rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
              >
                C’est parti !
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
