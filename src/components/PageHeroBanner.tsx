import React from 'react';

interface PageHeroBannerProps {
  imageSrc: string;
  imageAlt: string;
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  imagePositionClass?: string;
}

export const PageHeroBanner: React.FC<PageHeroBannerProps> = ({
  imageSrc,
  imageAlt,
  title,
  subtitle,
  actions,
  imagePositionClass = 'object-center',
}) => {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-slate-200/80 dark:border-slate-800/90 bg-[#081020] shadow-lg shadow-slate-950/15 dark:shadow-black/35">
      <img
        src={imageSrc}
        alt={imageAlt}
        className={`absolute inset-0 h-full w-full object-cover ${imagePositionClass} transition-transform duration-700 ease-out group-hover:scale-[1.02]`}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#070E1C]/95 via-[#070E1C]/80 to-[#070E1C]/35 sm:to-[#070E1C]/20"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#070E1C]/75 via-transparent to-[#070E1C]/20"
      />

      <div className="relative z-10 flex flex-col gap-3.5 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-6 min-h-[124px] sm:min-h-[140px]">
        <div className="max-w-xl">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance drop-shadow-sm">
            {title}
          </h1>
          {subtitle && (
            <div className="mt-1.5 text-sm text-slate-200/90 drop-shadow-sm">{subtitle}</div>
          )}
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">{actions}</div>}
      </div>
    </div>
  );
};
