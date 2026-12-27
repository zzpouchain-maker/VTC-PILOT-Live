import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Minus,
  Radar,
  Scan,
  Square,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import { useAutoOcrBubble } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatEuro, formatNumber } from '../lib/format';
import {
  computeRideAverageNote,
  evaluateTrafficRisk,
  getApproachTier,
  getHourlyTier,
  getKmTier,
  ThresholdTier,
} from '../lib/thresholds';
import { CourseAnalyse } from '../types/vtc';

interface DocumentPipApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPipApi;
  }
}

const HUD_TIER_COLORS: Record<
  ThresholdTier,
  {
    hex: string;
    glowHex: string;
    borderClass: string;
    textClass: string;
    badgeClass: string;
    shadowStyle: string;
  }
> = {
  vert: {
    hex: '#00E88F',
    glowHex: 'rgba(0, 232, 143, 0.35)',
    borderClass: 'border-[#00E88F]',
    textClass: 'text-[#00E88F]',
    badgeClass: 'border-[#00E88F]/70 bg-[#00E88F]/10 text-[#00E88F]',
    shadowStyle: '0 0 24px rgba(0, 232, 143, 0.25)',
  },
  jaune: {
    hex: '#F59E0B',
    glowHex: 'rgba(245, 158, 11, 0.35)',
    borderClass: 'border-amber-400',
    textClass: 'text-amber-400',
    badgeClass: 'border-amber-400/75 bg-amber-400/10 text-amber-300',
    shadowStyle: '0 0 24px rgba(245, 158, 11, 0.25)',
  },
  rouge: {
    hex: '#FF3B53',
    glowHex: 'rgba(255, 59, 83, 0.35)',
    borderClass: 'border-[#FF3B53]',
    textClass: 'text-[#FF3B53]',
    badgeClass: 'border-[#FF3B53]/75 bg-[#FF3B53]/10 text-[#FF4D63]',
    shadowStyle: '0 0 24px rgba(255, 59, 83, 0.26)',
  },
};

function getOfferNumbers(offer: CourseAnalyse) {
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

  const approchePct =
    offer.score_approche_pct_calc != null
      ? Number(offer.score_approche_pct_calc)
      : offer.score_approche_pct != null
        ? Number(offer.score_approche_pct)
        : distTotal > 0 && offer.distance_approche_km != null
          ? (Number(offer.distance_approche_km) / distTotal) * 100
          : 0;

  return { prix, distTotal, tempsTotal, euroKm, euroHeure, approchePct };
}

export const BulleFlottante: React.FC = () => {
  const { settings } = useDriverSettings();
  const { isFeatureUnlocked, openPaywall } = useEntitlements();
  const {
    pendingOffers,
    activeOffer,
    isBubbleMinimized,
    setBubbleMinimized,
    showOfferInBubble,
    dismissActiveOffer,
    isScreenScanning,
    isAnalyzingFrame,
    scanError,
    clearScanError,
    decisionSaving,
    stopScreenScan,
    triggerManualScreenCapture,
    acceptOffer,
    refuseOffer,
  } = useAutoOcrBubble();

  const [logoError, setLogoError] = useState(false);
  const [pipSupported] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.documentPictureInPicture)
  );
  const [pipActive, setPipActive] = useState(false);

  // Sync a dedicated Document Picture-in-Picture mini-window when requested by the user
  const openInPipWindow = async () => {
    if (!window.documentPictureInPicture || !activeOffer) return;
    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 390,
        height: 520,
      });
      setPipActive(true);

      const { prix, distTotal, tempsTotal, euroKm, euroHeure, approchePct } =
        getOfferNumbers(activeOffer);

      const hourlyTier = getHourlyTier(euroHeure, settings);
      const kmTier = getKmTier(euroKm, settings);
      const approachTier = getApproachTier(approchePct);
      const pipTraffic = evaluateTrafficRisk({
        platformMin: tempsTotal,
        realMin: activeOffer.google_temps_min,
        prix,
        settings,
      });
      const noteInfo = computeRideAverageNote({
        approachPct:
          activeOffer.score_approche_pct_calc ??
          activeOffer.score_approche_pct ??
          (distTotal > 0 ? approchePct : null),
        hourlyRate: euroHeure > 0 ? euroHeure : null,
        kmRate: euroKm > 0 ? euroKm : null,
        settings,
      });
      const globalTier: ThresholdTier = noteInfo.note !== null ? noteInfo.tier : hourlyTier;

      const tierHex: Record<ThresholdTier, string> = {
        vert: '#00E88F',
        jaune: '#F59E0B',
        rouge: '#FF3B53',
      };

      const doc = pipWin.document;
      doc.title = 'VTC-Profit Live — Course en attente';
      doc.body.style.margin = '0';
      doc.body.style.background = '#050A14';
      doc.body.style.color = '#F8FAFC';
      doc.body.style.fontFamily = "'Plus Jakarta Sans', system-ui, sans-serif";
      doc.body.style.display = 'flex';
      doc.body.style.alignItems = 'center';
      doc.body.style.justifyContent = 'center';
      doc.body.style.minHeight = '100vh';
      doc.body.style.padding = '12px';
      doc.body.style.boxSizing = 'border-box';

      const container = doc.createElement('div');
      container.style.width = '100%';
      container.style.maxWidth = '355px';
      container.style.background = 'linear-gradient(180deg, #091223 0%, #050914 100%)';
      container.style.border = `1px solid ${tierHex[globalTier]}55`;
      container.style.borderRadius = '28px';
      container.style.padding = '18px';
      container.style.boxShadow = '0 20px 50px rgba(0,0,0,0.65)';

      const dest =
        [activeOffer.ville_arrivee, activeOffer.cp_arrivee].filter(Boolean).join(' ') ||
        activeOffer.adresse_arrivee ||
        activeOffer.adresse_depart ||
        'Destination analysée';

      const starFilledCount =
        noteInfo.note !== null
          ? noteInfo.note >= 7.5
            ? 3
            : noteInfo.note >= 5
              ? 2
              : 1
          : globalTier === 'vert'
            ? 3
            : globalTier === 'jaune'
              ? 2
              : 1;

      const starsHtml = [1, 2, 3]
        .map((idx) =>
          idx <= starFilledCount
            ? `<span style="color:${tierHex[globalTier]};font-size:15px;">★</span>`
            : `<span style="color:#334155;font-size:15px;">☆</span>`
        )
        .join('');

      container.innerHTML = `
        <div style="text-align:center;padding:16px 12px;border-radius:999px;border:2.5px solid ${tierHex[globalTier]};background:#060C18;margin:0 auto 14px;width:210px;box-shadow:0 0 24px ${tierHex[globalTier]}33;">
          <div id="pip-platform" style="display:inline-block;padding:2px 10px;border-radius:8px;border:1px solid ${tierHex[globalTier]}99;font-size:11px;font-weight:800;color:${tierHex[globalTier]};letter-spacing:0.06em;text-transform:uppercase;"></div>
          <div id="pip-meta" style="font-size:11px;color:#94a3b8;margin-top:8px;"></div>
          <div id="pip-prix" style="font-size:32px;font-weight:800;color:#f8fafc;margin:4px 0;font-variant-numeric:tabular-nums;"></div>
          <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
            <span>${starsHtml}</span>
            <span id="pip-note" style="font-size:12px;font-weight:700;color:${tierHex[globalTier]};font-variant-numeric:tabular-nums;"></span>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;text-align:center;">
          <div style="background:#070E1D;border:2px solid ${tierHex[kmTier]};border-radius:999px;padding:10px 6px;">
            <div id="pip-km-rate" style="font-size:14px;font-weight:800;color:${tierHex[kmTier]};font-variant-numeric:tabular-nums;"></div>
            <div style="font-size:9px;color:#94a3b8;margin-top:2px;">€/KM</div>
          </div>
          <div style="background:#070E1D;border:2.5px solid ${tierHex[hourlyTier]};border-radius:999px;padding:10px 6px;">
            <div id="pip-heure" style="font-size:16px;font-weight:800;color:${tierHex[hourlyTier]};font-variant-numeric:tabular-nums;"></div>
            <div style="font-size:9px;color:#94a3b8;margin-top:2px;">€/HEURE</div>
          </div>
          <div style="background:#070E1D;border:2px solid ${tierHex[approachTier]};border-radius:999px;padding:10px 6px;">
            <div id="pip-approche" style="font-size:14px;font-weight:800;color:${tierHex[approachTier]};font-variant-numeric:tabular-nums;"></div>
            <div style="font-size:9px;color:#94a3b8;margin-top:2px;">APPROCHE</div>
          </div>
        </div>
        <div id="pip-traffic" style="display:${pipTraffic.hasComparison ? 'block' : 'none'};font-size:11px;font-weight:700;text-align:center;margin-bottom:10px;padding:6px 10px;border-radius:10px;border:1px solid ${
          pipTraffic.level === 'bouchons_forts'
            ? '#FF3B5388'
            : pipTraffic.level === 'bouchons_moderes'
              ? '#F59E0B88'
              : '#00E88F66'
        };color:${
          pipTraffic.level === 'bouchons_forts'
            ? '#FF4D63'
            : pipTraffic.level === 'bouchons_moderes'
              ? '#FBBF24'
              : '#00E88F'
        };background:${
          pipTraffic.level === 'bouchons_forts'
            ? 'rgba(255,59,83,0.12)'
            : pipTraffic.level === 'bouchons_moderes'
              ? 'rgba(245,158,11,0.12)'
              : 'rgba(0,232,143,0.1)'
        };"></div>
        <div id="pip-dest" style="font-size:11px;color:#cbd5e1;text-align:center;margin-bottom:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button id="pip-refuse" style="min-height:46px;border-radius:14px;border:none;background:#e11d48;color:white;font-weight:700;font-size:13px;cursor:pointer;">REFUSER</button>
          <button id="pip-accept" style="min-height:46px;border-radius:14px;border:none;background:#059669;color:white;font-weight:700;font-size:13px;cursor:pointer;">ACCEPTER</button>
        </div>
      `;

      doc.body.appendChild(container);

      const setText = (id: string, value: string) => {
        const el = doc.getElementById(id);
        if (el) el.textContent = value;
      };
      setText('pip-platform', activeOffer.plateforme || 'VTC');
      setText(
        'pip-meta',
        `${formatNumber(distTotal, 1)} km · ${formatNumber(tempsTotal, 0)} min${pipTraffic.hasComparison ? ' ann.' : ''}`
      );
      setText('pip-prix', formatEuro(prix));
      setText('pip-note', noteInfo.note !== null ? `${formatNumber(noteInfo.note, 1)}/10` : '');
      setText('pip-km-rate', `${formatNumber(euroKm, 2)} €`);
      setText('pip-heure', `${formatNumber(euroHeure, 0)} €`);
      setText('pip-approche', `${formatNumber(approchePct, 0)}%`);
      if (pipTraffic.hasComparison && pipTraffic.realMin !== null) {
        const sign = pipTraffic.deltaMin >= 0 ? '+' : '';
        const prefix =
          pipTraffic.level === 'bouchons_forts'
            ? 'Bouchons forts · '
            : pipTraffic.level === 'bouchons_moderes'
              ? 'Risque bouchons · '
              : 'Trafic fluide · ';
        setText(
          'pip-traffic',
          `${prefix}Réel ${formatNumber(pipTraffic.realMin, 0)} min (${sign}${formatNumber(pipTraffic.deltaMin, 0)} min / ${sign}${formatNumber(pipTraffic.deltaPct, 0)}%)`
        );
      }
      setText('pip-dest', dest);

      doc.getElementById('pip-refuse')?.addEventListener('click', async () => {
        await refuseOffer(activeOffer);
        pipWin.close();
      });

      doc.getElementById('pip-accept')?.addEventListener('click', async () => {
        await acceptOffer(activeOffer);
        pipWin.close();
      });

      pipWin.addEventListener('pagehide', () => {
        setPipActive(false);
      });
    } catch {
      setPipActive(false);
    }
  };

  // Close PiP state if offer disappears
  useEffect(() => {
    if (!activeOffer) setPipActive(false);
  }, [activeOffer]);

  // Compact live status / error / minimized floating radar pill
  if (!activeOffer || isBubbleMinimized) {
    if (!isScreenScanning && !isAnalyzingFrame && !scanError && pendingOffers.length === 0) {
      return null;
    }

    return (
      <div className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40 flex flex-col items-end gap-2 max-w-[92vw]">
        {scanError && (
          <div className="flex items-center gap-2 rounded-2xl border border-rose-500/40 bg-[#1B1020]/95 backdrop-blur-md px-3.5 py-2.5 text-xs text-rose-200 shadow-xl shadow-black/40">
            <span className="font-medium">{scanError}</span>
            <button
              type="button"
              onClick={clearScanError}
              aria-label="Fermer l'erreur"
              className="rounded-lg p-1 text-rose-300 hover:bg-rose-500/20 shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {(isScreenScanning || isAnalyzingFrame) && (
          <div className="flex items-center gap-2 rounded-2xl border border-cyan-500/35 bg-[#0D172B]/95 backdrop-blur-md px-3.5 py-2.5 text-xs text-white shadow-xl shadow-black/30">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-cyan-400" />
            <span className="font-medium whitespace-nowrap">
              {isAnalyzingFrame ? 'Analyse OCR de la capture...' : 'Veille écran active'}
            </span>
            {isScreenScanning && (
              <>
                <button
                  type="button"
                  onClick={() => triggerManualScreenCapture()}
                  disabled={isAnalyzingFrame}
                  title="Scanner l'écran maintenant"
                  className="rounded-lg bg-cyan-500/20 px-2 py-1 font-semibold text-cyan-300 hover:bg-cyan-500/30 disabled:opacity-50"
                >
                  <Scan className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={stopScreenScan}
                  title="Arrêter la veille écran"
                  className="rounded-lg bg-red-500/20 px-2 py-1 font-semibold text-red-300 hover:bg-red-500/30"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        )}

        {pendingOffers.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const first = pendingOffers[0];
              if (!first) return;
              if (!isFeatureUnlocked('ocr_bulle')) {
                openPaywall('ocr_bulle');
                return;
              }
              showOfferInBubble(first);
            }}
            className="flex items-center gap-2.5 rounded-full border border-emerald-500/50 bg-[#0D172B] px-4 py-2.5 text-xs font-bold text-white shadow-2xl shadow-emerald-500/20 hover:bg-[#13213D] transition-transform active:scale-95"
          >
            <Radar className="h-4 w-4 text-emerald-400" />
            <span>
              {pendingOffers.length} course{pendingOffers.length > 1 ? 's' : ''} à valider
            </span>
          </button>
        )}
      </div>
    );
  }

  const { prix, distTotal, tempsTotal, euroKm, euroHeure, approchePct } =
    getOfferNumbers(activeOffer);

  const hourlyTier = getHourlyTier(euroHeure, settings);
  const kmTier = getKmTier(euroKm, settings);
  const approachTier = getApproachTier(approchePct);
  const trafficRisk = evaluateTrafficRisk({
    platformMin: tempsTotal,
    realMin: activeOffer.google_temps_min,
    prix,
    settings,
  });

  const noteResult = computeRideAverageNote({
    approachPct:
      activeOffer.score_approche_pct_calc ??
      activeOffer.score_approche_pct ??
      (distTotal > 0 && activeOffer.distance_approche_km != null ? approchePct : null),
    hourlyRate: euroHeure > 0 ? euroHeure : null,
    kmRate: euroKm > 0 ? euroKm : null,
    settings,
  });

  const globalTier: ThresholdTier = noteResult.note !== null ? noteResult.tier : hourlyTier;
  const globalHud = HUD_TIER_COLORS[globalTier];
  const kmHud = HUD_TIER_COLORS[kmTier];
  const hourlyHud = HUD_TIER_COLORS[hourlyTier];
  const approachHud = HUD_TIER_COLORS[approachTier];

  // Sweep progress around the outer arc (25%..95%) derived from the 0..10 analysis score
  const scoreProgress =
    noteResult.note !== null
      ? Math.max(0.18, Math.min(0.92, noteResult.note / 10))
      : globalTier === 'vert'
        ? 0.82
        : globalTier === 'jaune'
          ? 0.56
          : 0.34;

  const arcRadius = 136;
  const arcCircumference = 2 * Math.PI * arcRadius;
  const arcDashLength = arcCircumference * scoreProgress;

  const filledStars =
    noteResult.note !== null
      ? noteResult.note >= 7.5
        ? 3
        : noteResult.note >= 5
          ? 2
          : 1
      : globalTier === 'vert'
        ? 3
        : globalTier === 'jaune'
          ? 2
          : 1;

  const destinationText =
    [activeOffer.ville_arrivee, activeOffer.cp_arrivee].filter(Boolean).join(' ') ||
    activeOffer.adresse_arrivee ||
    activeOffer.adresse_depart ||
    null;

  const platformLabel = (activeOffer.plateforme || 'VTC').replace(/\s*\(exemple\)/i, '').trim() || 'VTC';

  return (
    <div
      role="dialog"
      aria-label="Bulle flottante analyse de course"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        className="relative w-full max-w-[392px] rounded-[32px] border border-slate-800/90 bg-[#050A14] px-4 pt-4 pb-5 text-white shadow-2xl shadow-black/80 overflow-hidden"
        style={{ boxShadow: `0 24px 64px rgba(0, 0, 0, 0.82), 0 0 36px ${globalHud.glowHex}` }}
      >
        {/* Subtle top ambient radial aura */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-64 w-64 rounded-full blur-3xl opacity-25"
          style={{ backgroundColor: globalHud.hex }}
        />

        {/* Compact top header strip */}
        <div className="relative z-20 flex items-center justify-between px-1 mb-1">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#0A1324] overflow-hidden">
              {!logoError ? (
                <img
                  src="/assets/aistudio/Logo_futuriste_automobile_VTC-PROFIT_dcd57f81.png"
                  alt="VTC-Profit Live"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="font-display text-[9px] font-extrabold text-emerald-400">VP</span>
              )}
            </div>
            <span className="text-[11px] font-semibold tracking-wide text-slate-300 truncate">
              {pendingOffers.length > 1
                ? `${pendingOffers.length} offres en attente`
                : 'Analyse VTC-Profit'}
            </span>
          </div>

          {pipSupported && !pipActive && (
            <button
              type="button"
              onClick={openInPipWindow}
              title="Détacher la bulle flottante (PiP)"
              aria-label="Détacher la bulle flottante"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-700/80 bg-[#0B1528] text-slate-300 hover:border-cyan-400/60 hover:text-cyan-300 transition-colors"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Sweeping Radial Cockpit HUD */}
        <div className="relative z-10 flex flex-col items-center">
          <div className="relative flex h-[324px] w-[316px] items-center justify-center">
            {/* Outer Sweeping Gauge Ring */}
            <svg
              viewBox="0 0 304 304"
              className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[296px] w-[296px]"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="vtcSweepGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={globalHud.hex} stopOpacity="1" />
                  <stop offset="65%" stopColor={globalHud.hex} stopOpacity="0.65" />
                  <stop offset="100%" stopColor={globalHud.hex} stopOpacity="0.18" />
                </linearGradient>
                <radialGradient id="vtcSweepWash" cx="50%" cy="50%" r="50%">
                  <stop offset="62%" stopColor={globalHud.hex} stopOpacity="0" />
                  <stop offset="86%" stopColor={globalHud.hex} stopOpacity="0.14" />
                  <stop offset="100%" stopColor={globalHud.hex} stopOpacity="0.03" />
                </radialGradient>
              </defs>

              {/* Dark base corona track */}
              <circle
                cx="152"
                cy="152"
                r={arcRadius}
                fill="none"
                stroke="rgba(30, 41, 59, 0.72)"
                strokeWidth="26"
              />

              {/* Subtle inner amber reference tick near top-left */}
              <circle
                cx="152"
                cy="152"
                r={arcRadius - 22}
                fill="none"
                stroke="rgba(245, 158, 11, 0.75)"
                strokeWidth="4"
                strokeDasharray="24 900"
                transform="rotate(-112 152 152)"
                strokeLinecap="round"
              />

              {/* Sweeping glow band */}
              <circle
                cx="152"
                cy="152"
                r={arcRadius - 4}
                fill="none"
                stroke="url(#vtcSweepWash)"
                strokeWidth="36"
                strokeDasharray={`${arcDashLength} ${arcCircumference}`}
                transform="rotate(-90 152 152)"
              />

              {/* Sharp neon outer progress arc */}
              <circle
                cx="152"
                cy="152"
                r={arcRadius + 6}
                fill="none"
                stroke="url(#vtcSweepGrad)"
                strokeWidth="5"
                strokeDasharray={`${arcDashLength} ${arcCircumference}`}
                strokeLinecap="round"
                transform="rotate(-90 152 152)"
              />
            </svg>

            {/* Top-right ring action: Close / Dismiss */}
            <button
              type="button"
              onClick={() => dismissActiveOffer(activeOffer.id)}
              title="Masquer"
              aria-label="Masquer"
              className="absolute top-[22px] right-[26px] z-30 flex h-8 w-8 items-center justify-center rounded-full border border-slate-700/90 bg-[#0B1528]/95 text-slate-300 shadow-lg hover:border-white/50 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>

            {/* Left ring action: Minimize to pill */}
            <button
              type="button"
              onClick={() => setBubbleMinimized(true)}
              title="Réduire la bulle en pastille"
              aria-label="Réduire la bulle en pastille"
              className="absolute top-[134px] left-[2px] z-30 flex h-8 w-8 items-center justify-center rounded-full border border-slate-700/90 bg-[#0B1528]/95 text-slate-300 shadow-lg hover:border-white/50 hover:text-white transition-colors"
            >
              <Minus className="h-4 w-4" />
            </button>

            {/* Central Neon Dial */}
            <div
              className={`relative z-20 -mt-6 flex h-[196px] w-[196px] flex-col items-center justify-center rounded-full border-[2.5px] bg-[#060C18]/95 px-3 text-center ${globalHud.borderClass}`}
              style={{ boxShadow: globalHud.shadowStyle }}
            >
              {/* Platform neon pill */}
              <span
                className={`rounded-md border px-2.5 py-0.5 font-display text-[11px] font-extrabold tracking-wider uppercase ${globalHud.badgeClass}`}
              >
                {platformLabel}
              </span>

              {/* Distance & Platform-announced duration summary */}
              <p className="mt-2 font-mono-nums text-xs font-semibold text-slate-300">
                {formatNumber(distTotal, 1)} km · {formatNumber(tempsTotal, 0)} min
                {trafficRisk.hasComparison ? ' ann.' : ''}
              </p>

              {/* Hero Price */}
              <p
                className="mt-1 font-mono-nums text-[32px] font-extrabold tracking-tight text-white leading-none"
                style={{ textShadow: '0 0 18px rgba(255, 255, 255, 0.28)' }}
              >
                {formatEuro(prix)}
              </p>

              {/* Dynamic Stars + Score /10 */}
              <div className="mt-2 flex items-center justify-center gap-1.5">
                <div className="flex items-center gap-0.5" aria-hidden="true">
                  {[1, 2, 3].map((idx) => {
                    const active = idx <= filledStars;
                    return (
                      <Star
                        key={idx}
                        className={`h-4 w-4 ${
                          active ? globalHud.textClass : 'text-slate-700'
                        }`}
                        fill={active ? 'currentColor' : 'none'}
                      />
                    );
                  })}
                </div>
                {noteResult.note !== null && (
                  <span className={`font-mono-nums text-xs font-bold ${globalHud.textClass}`}>
                    {formatNumber(noteResult.note, 1)}/10
                  </span>
                )}
              </div>
            </div>

            {/* 3 Bottom Overlapping Satellite Circles (User's own 3 analysis metrics) */}
            <div className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 flex items-end justify-center gap-2.5">
              {/* Left Satellite: €/km */}
              <div
                className={`flex h-[82px] w-[82px] flex-col items-center justify-center rounded-full border-[2.5px] bg-[#070E1D] px-1 text-center shadow-xl ${kmHud.borderClass}`}
                style={{ boxShadow: `0 6px 20px rgba(0,0,0,0.6), 0 0 14px ${kmHud.glowHex}` }}
              >
                <span className={`font-mono-nums text-[15px] font-extrabold leading-none ${kmHud.textClass}`}>
                  {formatNumber(euroKm, 2)} €
                </span>
                <span className="mt-1 text-[9px] font-bold tracking-wider uppercase text-slate-400 leading-none">
                  €/km
                </span>
              </div>

              {/* Center Elevated Satellite: €/h */}
              <div
                className={`-mb-1 flex h-[100px] w-[100px] flex-col items-center justify-center rounded-full border-[3px] bg-[#060C18] px-1.5 text-center shadow-2xl ${hourlyHud.borderClass}`}
                style={{ boxShadow: `0 8px 24px rgba(0,0,0,0.7), 0 0 18px ${hourlyHud.glowHex}` }}
              >
                <span className={`font-mono-nums text-xl font-extrabold leading-none ${hourlyHud.textClass}`}>
                  {formatNumber(euroHeure, 0)} €
                </span>
                <span className="mt-1.5 text-[9.5px] font-bold tracking-wider uppercase text-slate-300 leading-none">
                  €/heure
                </span>
              </div>

              {/* Right Satellite: Approche % */}
              <div
                className={`flex h-[82px] w-[82px] flex-col items-center justify-center rounded-full border-[2.5px] bg-[#070E1D] px-1 text-center shadow-xl ${approachHud.borderClass}`}
                style={{ boxShadow: `0 6px 20px rgba(0,0,0,0.6), 0 0 14px ${approachHud.glowHex}` }}
              >
                <span
                  className={`font-mono-nums text-[15px] font-extrabold leading-none ${approachHud.textClass}`}
                >
                  {formatNumber(approchePct, 0)}%
                </span>
                <span className="mt-1 text-[9px] font-bold tracking-wider uppercase text-slate-400 leading-none">
                  Approche
                </span>
              </div>
            </div>
          </div>

          {/* Preserved under-dial breakdown, traffic risk & destination */}
          <div className="mt-3.5 w-full space-y-2 text-center">
            {trafficRisk.hasComparison && trafficRisk.realMin !== null && (
              <div
                className={`mx-auto inline-flex max-w-full flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold ${
                  trafficRisk.level === 'bouchons_forts'
                    ? 'border-[#FF3B53]/55 bg-[#FF3B53]/12 text-[#FF6B7D]'
                    : trafficRisk.level === 'bouchons_moderes'
                      ? 'border-amber-400/55 bg-amber-400/12 text-amber-300'
                      : 'border-[#00E88F]/40 bg-[#00E88F]/10 text-[#00E88F]'
                }`}
              >
                {trafficRisk.isRisk ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {trafficRisk.level === 'bouchons_forts'
                    ? 'Bouchons forts'
                    : trafficRisk.level === 'bouchons_moderes'
                      ? 'Risque bouchons'
                      : 'Trafic fluide'}
                </span>
                <span className="font-mono-nums text-white/95">
                  · Réel {formatNumber(trafficRisk.realMin, 0)} min
                </span>
                <span className="font-mono-nums opacity-90">
                  ({trafficRisk.deltaMin >= 0 ? '+' : ''}
                  {formatNumber(trafficRisk.deltaMin, 0)} min /{' '}
                  {trafficRisk.deltaPct >= 0 ? '+' : ''}
                  {formatNumber(trafficRisk.deltaPct, 0)}%)
                </span>
                {trafficRisk.isRisk && trafficRisk.realEuroHeure !== null && (
                  <span className="font-mono-nums opacity-90">
                    · ≈ {formatNumber(trafficRisk.realEuroHeure, 0)} €/h réel
                  </span>
                )}
              </div>
            )}

            {(activeOffer.distance_approche_km != null ||
              activeOffer.distance_course_km != null ||
              activeOffer.temps_approche_min != null ||
              activeOffer.temps_course_min != null) && (
              <p className="font-mono-nums text-[11px] text-slate-400">
                Approche : {formatNumber(activeOffer.distance_approche_km ?? 0, 1)} km (
                {formatNumber(activeOffer.temps_approche_min ?? 0, 0)} min) · Course :{' '}
                {formatNumber(activeOffer.distance_course_km ?? 0, 1)} km (
                {formatNumber(activeOffer.temps_course_min ?? 0, 0)} min)
              </p>
            )}

            {destinationText && (
              <p className="inline-flex max-w-full items-center justify-center gap-1.5 text-xs text-slate-200">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                <span className="truncate">{destinationText}</span>
              </p>
            )}
          </div>
        </div>

        {/* Preserved 2 thumb-friendly Accept / Refuse buttons */}
        <div className="relative z-10 mt-4 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={decisionSaving}
            onClick={() => refuseOffer(activeOffer)}
            className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl bg-rose-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.98] transition-all disabled:opacity-60"
          >
            <XCircle className="h-5 w-5 shrink-0" />
            <span>REFUSER</span>
          </button>

          <button
            type="button"
            disabled={decisionSaving}
            onClick={() => acceptOffer(activeOffer)}
            className="flex min-h-[50px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-600/25 hover:bg-emerald-500 active:scale-[0.98] transition-all disabled:opacity-60"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>ACCEPTER</span>
          </button>
        </div>
      </div>
    </div>
  );
};
