import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isNativeApp, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || isNativeApp) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const result = await install();
      if (result === 'unavailable') {
        setShowGuide(true);
      }
    } else {
      setShowGuide(true);
    }
  };

  const guideModal = showGuide ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-title"
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) setShowGuide(false);
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-500">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="pwa-install-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Installer VTC-Profit Live
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isIOS
                  ? 'Sur iPhone / iPad (Safari)'
                  : isAndroid
                    ? 'Sur Android (Chrome)'
                    : 'Sur ordinateur ou téléphone'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide(false)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300">
          {isIOS ? (
            <>
              <p>
                1. Ouvrez cette page dans <strong>Safari</strong>.
              </p>
              <p>
                2. Touchez le bouton <strong>Partager</strong> (carré avec flèche vers le haut).
              </p>
              <p>
                3. Faites défiler et choisissez <strong>Sur l&apos;écran d&apos;accueil</strong>.
              </p>
            </>
          ) : (
            <>
              <p>
                1. Assurez-vous d&apos;être dans <strong>Google Chrome</strong> (hors navigation
                intégrée).
              </p>
              <p>
                2. Touchez le menu <strong>⋮</strong> en haut à droite du navigateur.
              </p>
              <p>
                3. Sélectionnez <strong>Installer l&apos;application</strong> ou{' '}
                <strong>Ajouter à l&apos;écran d&apos;accueil</strong>.
              </p>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowGuide(false)}
          className="mt-5 w-full min-h-[44px] rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors"
        >
          Compris
        </button>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 active:scale-[0.98] whitespace-nowrap shrink-0"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{compact ? 'Installer' : "Installer l'app"}</span>
      </button>

      {guideModal && typeof document !== 'undefined'
        ? createPortal(guideModal, document.body)
        : null}
    </>
  );
};
