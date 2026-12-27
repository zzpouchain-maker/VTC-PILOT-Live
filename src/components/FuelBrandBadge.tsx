import React from 'react';
import { Fuel } from 'lucide-react';

interface FuelBrandBadgeProps {
  brandName?: string | null;
  brandShortName?: string | null;
  stationName?: string | null;
}

function normalizeBrandKey(
  brandShortName?: string | null,
  brandName?: string | null,
  stationName?: string | null
): string {
  const short = (brandShortName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (short && short !== 'independant' && short !== 'sansenseigne') {
    return short;
  }

  const combined = `${brandName || ''} ${stationName || ''}`.toLowerCase();
  if (combined.includes('total') && combined.includes('access')) return 'totalaccess';
  if (combined.includes('total')) return 'total';
  if (combined.includes('intermarch')) return 'intermarche';
  if (combined.includes('leclerc')) return 'eleclerc';
  if (combined.includes('carrefour') && combined.includes('market')) return 'carrefourmarket';
  if (combined.includes('carrefour') && combined.includes('contact')) return 'carrefourcontact';
  if (combined.includes('carrefour')) return 'carrefour';
  if (combined.includes('super u') || combined.includes('hyper u') || combined.includes('système u') || combined.includes('systeme u')) {
    return 'systemeu';
  }
  if (combined.includes('esso') && combined.includes('express')) return 'essoexpress';
  if (combined.includes('esso')) return 'esso';
  if (combined.includes('auchan')) return 'auchan';
  if (combined.includes('shell')) return 'shell';
  if (/\bbp\b/.test(combined)) return 'bp';
  if (combined.includes('avia')) return 'avia';
  if (combined.includes('eni') || combined.includes('agip')) return 'eni';
  if (combined.includes('dyneff')) return 'dyneff';
  if (combined.includes('elan') || combined.includes('élan')) return 'elan';
  if (combined.includes('cora')) return 'cora';
  if (combined.includes('casino')) return 'casino';
  if (combined.includes('netto')) return 'netto';
  return short || 'generic';
}

export const FuelBrandBadge: React.FC<FuelBrandBadgeProps> = ({
  brandName,
  brandShortName,
  stationName,
}) => {
  const key = normalizeBrandKey(brandShortName, brandName, stationName);

  // TotalEnergies / TotalEnergies Access
  if (key === 'total' || key === 'totalaccess') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 dark:border-slate-700 shadow-xs"
        title={brandName || 'TotalEnergies'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <path
            d="M8 14C13 8 25 8 30 13C34 17 31 24 23 26C17 27 14 30 16 33"
            fill="none"
            stroke="#ED1C24"
            strokeWidth="4.2"
            strokeLinecap="round"
          />
          <path
            d="M11 22C14 15 26 14 29 20C31 24 26 29 20 30"
            fill="none"
            stroke="#0070C0"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M17 11C22 10 29 14 28 20"
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="20" cy="21" r="2.6" fill="#10B981" />
        </svg>
      </div>
    );
  }

  // Esso / Esso Express
  if (key === 'esso' || key === 'essoexpress') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white border border-blue-200 shadow-xs"
        title={brandName || 'Esso'}
      >
        <svg viewBox="0 0 44 28" className="h-7 w-9" aria-hidden="true">
          <ellipse cx="22" cy="14" rx="20" ry="12" fill="#FFFFFF" stroke="#003DA5" strokeWidth="2.4" />
          <text
            x="22"
            y="18"
            textAnchor="middle"
            fill="#EE3124"
            fontSize="11.5"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
          >
            Esso
          </text>
        </svg>
      </div>
    );
  }

  // BP
  if (key === 'bp') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#007A33] border border-emerald-700 shadow-xs"
        title={brandName || 'BP'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <circle cx="20" cy="20" r="14" fill="#FFCC00" />
          <circle cx="20" cy="20" r="8" fill="#84BD00" />
          <circle cx="20" cy="20" r="3.8" fill="#FFFFFF" />
        </svg>
      </div>
    );
  }

  // Shell
  if (key === 'shell') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FBCE07] border border-amber-400 shadow-xs"
        title={brandName || 'Shell'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <path
            d="M20 7C11 7 6 14 7 22L12 31H28L33 22C34 14 29 7 20 7Z"
            fill="#FBCE07"
            stroke="#DD1D21"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <path
            d="M20 9V30M13 12L17 30M27 12L23 30"
            stroke="#DD1D21"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    );
  }

  // Intermarché
  if (key === 'intermarche') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D91E2A] border border-red-700 shadow-xs"
        title={brandName || 'Intermarché'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <path d="M9 30V11L20 21L31 11V30" fill="none" stroke="#FFFFFF" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="20" cy="10" r="2.6" fill="#FDE047" />
        </svg>
      </div>
    );
  }

  // E.Leclerc
  if (key === 'eleclerc') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0066B3] border border-blue-700 shadow-xs"
        title={brandName || 'E.Leclerc'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <circle cx="20" cy="20" r="15" fill="#FFFFFF" />
          <path d="M15 11V26H27" fill="none" stroke="#0066B3" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="27" cy="14" r="3.2" fill="#F28C00" />
        </svg>
      </div>
    );
  }

  // Carrefour / Carrefour Market / Contact
  if (key.startsWith('carrefour')) {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 dark:border-slate-700 shadow-xs"
        title={brandName || 'Carrefour'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <path d="M20 7L9 20L20 33L23 29L15 20L23 11Z" fill="#ED1C24" />
          <path d="M20 7L31 20L20 33L17 29L25 20L17 11Z" fill="#004E9E" />
        </svg>
      </div>
    );
  }

  // Système U / Super U / Hyper U
  if (key === 'systemeu' || key === 'superu' || key === 'hyperu') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200 dark:border-slate-700 shadow-xs"
        title={brandName || 'Système U'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <circle cx="20" cy="20" r="15" fill="#0072CE" />
          <path
            d="M14 13V22C14 25.5 16.5 28 20 28C23.5 28 26 25.5 26 22V13"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="4.2"
            strokeLinecap="round"
          />
          <circle cx="28" cy="11" r="3" fill="#E30613" />
        </svg>
      </div>
    );
  }

  // Auchan
  if (key === 'auchan') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white border border-red-200 shadow-xs"
        title={brandName || 'Auchan'}
      >
        <svg viewBox="0 0 40 40" className="h-8 w-8" aria-hidden="true">
          <path d="M11 29L20 10L29 29" fill="none" stroke="#E2001A" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="20" cy="23" r="3.4" fill="#3AAA35" />
        </svg>
      </div>
    );
  }

  // Avia
  if (key === 'avia') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D6001C] border border-red-700 shadow-xs"
        title={brandName || 'Avia'}
      >
        <span className="font-display text-xs font-black tracking-tight text-white">AVIA</span>
      </div>
    );
  }

  // Eni / Agip
  if (key === 'eni' || key === 'agip') {
    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FFD100] border border-amber-400 shadow-xs"
        title={brandName || 'Eni'}
      >
        <span className="font-display text-sm font-black tracking-tight text-slate-950">eni</span>
      </div>
    );
  }

  // Other named brand (Dyneff, Elan, Cora, Casino, Oil France, etc.)
  const cleanLabel = (brandName || '').trim();
  const hasRealBrand =
    cleanLabel.length > 0 &&
    !cleanLabel.toLowerCase().includes('indépendant') &&
    !cleanLabel.toLowerCase().includes('independant') &&
    !cleanLabel.toLowerCase().includes('sans enseigne');

  if (hasRealBrand) {
    const initials = cleanLabel
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 2);

    return (
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-800 dark:bg-slate-700 border border-slate-700 text-white shadow-xs"
        title={cleanLabel}
      >
        <span className="font-display text-xs font-extrabold tracking-wide">{initials || 'ST'}</span>
      </div>
    );
  }

  // Fallback generic pump icon
  return (
    <div
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300"
      title="Station-service"
    >
      <Fuel className="h-5 w-5" />
    </div>
  );
};
