import React, { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { CitySuggestion, searchFrenchCities } from '../lib/driverRadarApis';

interface CityAutocompleteInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  onSelectCity: (city: CitySuggestion) => void;
  placeholder?: string;
  showSearchIcon?: boolean;
  inputClassName?: string;
}

export const CityAutocompleteInput: React.FC<CityAutocompleteInputProps> = ({
  value,
  onChange,
  onSelectCity,
  placeholder = 'Tapez une ville ou CP (ex : M, ME, Melun)...',
  showSearchIcon = false,
  inputClassName = '',
}) => {
  const [suggestions, setSuggestions] = useState<CitySuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const suppressRef = useRef(true);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (suppressRef.current) return;
    const q = value.trim();
    if (!q) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const list = await searchFrenchCities(q, controller.signal);
        if (!controller.signal.aborted) {
          setSuggestions(list);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 140);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [value]);

  const handleSelect = (item: CitySuggestion) => {
    suppressRef.current = true;
    setSuggestions([]);
    setOpen(false);
    onSelectCity(item);
  };

  return (
    <div ref={containerRef} className="relative flex-1">
      {showSearchIcon && (
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
      )}
      <input
        type="text"
        value={value}
        onFocus={() => {
          if (suggestions.length > 0) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        onChange={(e) => {
          suppressRef.current = false;
          onChange(e.target.value);
          setOpen(true);
        }}
        autoComplete="off"
        placeholder={placeholder}
        className={`w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 ${
          showSearchIcon ? 'pl-9' : 'pl-3'
        } pr-8 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none ${inputClassName}`}
      />
      {value && (
        <button
          type="button"
          aria-label="Effacer la ville"
          onClick={() => {
            suppressRef.current = false;
            onChange('');
            setSuggestions([]);
            setOpen(false);
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-sm text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          ×
        </button>
      )}

      {open && (loading || suggestions.length > 0) && (
        <div
          role="listbox"
          aria-label="Villes suggérées"
          className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F182D] shadow-xl"
        >
          {loading && suggestions.length === 0 ? (
            <div className="flex items-center gap-2 px-3.5 py-2.5 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
              <span>Recherche des villes...</span>
            </div>
          ) : (
            suggestions.map((item) => (
              <button
                key={item.code}
                type="button"
                role="option"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(item);
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm hover:bg-emerald-50 dark:hover:bg-emerald-950/40 border-b last:border-b-0 border-slate-100 dark:border-slate-800/80 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  <span className="font-medium text-slate-900 dark:text-white truncate">
                    {item.name}
                  </span>
                  {item.postalCode && (
                    <span className="font-mono-nums text-xs text-slate-500 dark:text-slate-400 shrink-0">
                      {item.postalCode}
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-400 dark:text-slate-500 truncate shrink-0">
                  {item.department}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
