import React, { useEffect } from 'react';
import { ExternalLink, FileText, ShieldCheck, Trash2, X } from 'lucide-react';

interface LegalModalProps {
  open: boolean;
  onClose: () => void;
  initialSection?: 'privacy' | 'terms' | 'deletion';
}

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  onClose,
  initialSection = 'privacy',
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-700/80 bg-[#0B1324] text-slate-100 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-800 bg-[#0B1324]/95 backdrop-blur-md px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-400">
              {initialSection === 'deletion' ? (
                <Trash2 className="h-4 w-4 text-rose-400" />
              ) : initialSection === 'terms' ? (
                <FileText className="h-4 w-4 text-cyan-400" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
            </span>
            <div className="min-w-0">
              <h2
                id="legal-modal-title"
                className="font-display text-base sm:text-lg font-bold text-white truncate"
              >
                Confidentialité, Permissions &amp; CGU
              </h2>
              <p className="text-[11px] text-slate-400">VTC-Profit Live · v1.0.0</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4 text-xs sm:text-sm leading-relaxed text-slate-300">
          <section className="rounded-2xl border border-slate-800 bg-[#111C33]/80 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-white">
              1. Données personnelles &amp; confidentialité
            </h3>
            <p>
              Votre adresse e-mail sert uniquement à sécuriser l’accès à votre compte et synchroniser vos
              courses, analyses, charges et temps de travail via Supabase. Vos données ne sont jamais vendues
              ni cédées à des tiers.
            </p>
            <p>
              Contact RGPD &amp; support :{' '}
              <a
                href="mailto:zzpouchain@gmail.com"
                className="font-semibold text-cyan-300 underline hover:text-cyan-200"
              >
                zzpouchain@gmail.com
              </a>
              .
            </p>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#111C33]/80 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-white">
              2. Permissions Android (Caméra, GPS, Bulle flottante)
            </h3>
            <ul className="list-disc pl-5 space-y-1.5 text-xs text-slate-300">
              <li>
                <strong>Appareil photo :</strong> scan OCR de vos tickets carburant et factures d’entretien. Les
                images envoyées à l’analyse ne sont pas conservées après extraction.
              </li>
              <li>
                <strong>Localisation GPS :</strong> suivi kilométrique, stations carburant, gares/aéroports et
                événements autour de vous.
              </li>
              <li>
                <strong>Bulle flottante (optionnel) :</strong> affichage par-dessus d’autres applications pour
                évaluer une course en direct.
              </li>
            </ul>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#111C33]/80 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-white">
              3. Abonnements Google Play &amp; Vidéos récompensées
            </h3>
            <p className="text-xs">
              Les abonnements <strong>PRO</strong> et <strong>PREMIUM</strong> sont sans engagement et gérés
              directement par Google Play. Les utilisateurs gratuits peuvent activer certains modules 24 h via
              une vidéo publicitaire récompensée (AdMob).
            </p>
          </section>

          <section
            className={`rounded-2xl border p-4 space-y-2 ${
              initialSection === 'deletion'
                ? 'border-rose-500/55 bg-rose-500/10'
                : 'border-slate-800 bg-[#111C33]/80'
            }`}
          >
            <h3 className="font-display text-sm font-bold text-white">
              4. Suppression de compte et des données
            </h3>
            <p className="text-xs">
              Une fois connecté, vous pouvez supprimer immédiatement votre compte et toutes vos données dans{' '}
              <strong>Paramètres → Confidentialité &amp; Compte → Supprimer mon compte</strong>, ou par e-mail
              à{' '}
              <a
                href="mailto:zzpouchain@gmail.com?subject=Suppression%20compte%20VTC-Profit%20Live"
                className="font-semibold text-cyan-300 underline"
              >
                zzpouchain@gmail.com
              </a>
              .
            </p>
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#111C33]/80 p-4 space-y-1.5">
            <h3 className="font-display text-sm font-bold text-white">
              5. Conditions Générales d’Utilisation (CGU)
            </h3>
            <p className="text-xs">
              Les indicateurs financiers (marge nette, €/km, TVA, URSSAF) sont des estimations basées sur vos
              saisies et ne remplacent pas un avis comptable officiel. Utilisez l’application dans le respect
              du Code de la route.
            </p>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <a
              href="/confidentialite.html"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 transition-colors"
            >
              <span>Page publique complète</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
