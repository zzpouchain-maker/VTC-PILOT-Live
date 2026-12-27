import React from 'react';
import {
  CalendarCheck,
  Check,
  ExternalLink,
  FileText,
  Globe,
  MapPin,
  QrCode,
  ShieldCheck,
} from 'lucide-react';

const VTC_SITE_LIVE_URL = 'https://vtc-site-live-votre-site-vtc-cl-en-main.ai.studio/';
const VTC_SITE_LIVE_LOGO = '/assets/aistudio/Badge_VTC_noir_et_or_futuriste_c6fb4333.png';

const KEY_FEATURES = [
  {
    icon: Globe,
    text: 'Vitrine installable sur mobile (PWA) à votre nom (.fr / .com)',
  },
  {
    icon: MapPin,
    text: 'Estimateur sur carte (péages, majorations nuit/week-end, remises A/R, codes promo)',
  },
  {
    icon: CalendarCheck,
    text: 'Réservation aller simple, A/R, mise à disposition horaire & devis hors zone',
  },
  {
    icon: FileText,
    text: 'Bons de réservation VTC PDF, factures & avoirs (TVA ou art. 293 B)',
  },
  {
    icon: ShieldCheck,
    text: 'Espace client passager + Google Agenda (liens Waze), e-mails auto & WhatsApp',
  },
  {
    icon: QrCode,
    text: 'QR Code vCard, flyers véhicule, relances avis Google & statistiques',
  },
];

interface VtcSiteLivePromoProps {
  variant?: 'full' | 'compact';
}

export const VtcSiteLivePromo: React.FC<VtcSiteLivePromoProps> = ({ variant = 'full' }) => {
  if (variant === 'compact') {
    return (
      <section className="relative overflow-hidden rounded-2xl border border-amber-400/35 bg-[#09090B] text-white shadow-sm">
        <img
          src="/assets/vtc-site-live/banner.jpg"
          alt="VTC Site Live — votre site VTC privé sans commission"
          className="absolute inset-0 h-full w-full object-cover object-center opacity-30"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#09090B] via-[#09090B]/92 to-[#09090B]/70"
        />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src={VTC_SITE_LIVE_LOGO}
              alt="Logo VTC Site Live"
              className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 rounded-xl border border-amber-400/45 object-cover shadow-md bg-black"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Clients privés · 0 % commission
              </p>
              <h3 className="font-display text-base sm:text-lg font-bold text-white truncate">
                Votre propre site VTC clé en main
              </h3>
              <p className="mt-0.5 text-xs text-slate-300 line-clamp-2">
                Estimateur sur carte, réservation en ligne, bons VTC PDF, factures, Google Agenda &amp; espace client à votre nom.
              </p>
            </div>
          </div>

          <a
            href={VTC_SITE_LIVE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 transition-colors whitespace-nowrap"
          >
            <span>Découvrir VTC Site Live</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>
    );
  }

  return (
    <section className="relative overflow-hidden rounded-2xl border border-amber-400/40 bg-[#070709] text-white shadow-lg">
      {/* Background cinematic banner */}
      <img
        src="/assets/vtc-site-live/banner.jpg"
        alt="Berline VTC noire à Paris"
        className="absolute inset-0 h-full w-full object-cover object-right opacity-35"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#070709] via-[#070709]/95 to-[#070709]/65"
      />

      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-6 p-5 sm:p-6 items-center">
        <div className="space-y-4">
          <div className="flex items-start gap-4">
            <img
              src={VTC_SITE_LIVE_LOGO}
              alt="Logo officiel VTC Site Live"
              className="h-16 w-16 sm:h-20 sm:w-20 shrink-0 rounded-2xl border border-amber-400/50 object-cover shadow-xl bg-black lg:hidden"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Développez vos courses privées · 0 % commission
              </p>
              <h2 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-white leading-tight">
                VTC Site Live — Votre site VTC clé en main
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-300">
                Arrêtez de dépendre uniquement des plateformes : recevez vos propres réservations directes à votre nom avec un site pro complet.
              </p>
            </div>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs text-slate-200">
            {KEY_FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-2">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-400">
                  <Check className="h-3 w-3" />
                </span>
                <span className="inline-flex items-start gap-1.5 leading-snug">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-amber-300/90 mt-0.5 hidden sm:inline" />
                  <span>{text}</span>
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-1">
            <a
              href={VTC_SITE_LIVE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 hover:bg-amber-300 transition-colors whitespace-nowrap"
            >
              <span>Voir la démo &amp; l&apos;offre</span>
              <ExternalLink className="h-4 w-4" />
            </a>

            <div className="text-xs text-slate-300 leading-snug">
              <p className="font-mono-nums font-bold text-white">
                890 € HT <span className="font-normal text-slate-300">· 2× sans frais · livré sous 5–7 j</span>
              </p>
              <p className="text-[11px] text-slate-400">
                Maintenance : <strong className="text-amber-300">sur devis</strong> (hébergement et nom de domaine non inclus)
              </p>
            </div>
          </div>
        </div>

        {/* Right visual preview card on desktop */}
        <div className="hidden lg:block">
          <div className="overflow-hidden rounded-2xl border border-amber-400/35 bg-black/80 p-2 backdrop-blur-sm shadow-2xl">
            <img
              src={VTC_SITE_LIVE_LOGO}
              alt="Aperçu VTC Site Live noir et or"
              className="w-full rounded-xl object-cover aspect-square"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
