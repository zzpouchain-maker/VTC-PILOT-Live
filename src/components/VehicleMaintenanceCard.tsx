import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Gauge,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { formatEuro, formatNumber } from '../lib/format';
import {
  computeOdometerInfo,
  evaluateMaintenanceItem,
  getMaintenanceLevelStyles,
  normalizeMaintenanceState,
  RideKmRow,
} from '../lib/maintenance';
import { supabase } from '../lib/supabase';
import { FINANCES_UPDATED_EVENT } from './MonthlyGoalProjection';

interface VehicleMaintenanceCardProps {
  onOpenPage?: () => void;
}

export const VehicleMaintenanceCard: React.FC<VehicleMaintenanceCardProps> = ({
  onOpenPage,
}) => {
  const { user } = useAuth();
  const { settings } = useDriverSettings();
  const [rideRows, setRideRows] = useState<RideKmRow[]>([]);

  const savedState = useMemo(
    () => normalizeMaintenanceState(settings.entretienVehicule),
    [settings.entretienVehicule]
  );

  const loadRidesKm = useCallback(async () => {
    if (!user) return;
    const [platRes, privRes] = await Promise.all([
      supabase
        .from('courses')
        .select('kilometres, date_course, created_at')
        .eq('user_id', user.id)
        .limit(5000),
      supabase
        .from('courses_prives')
        .select('kilometres, date_course, created_at')
        .eq('user_id', user.id)
        .limit(5000),
    ]);
    setRideRows([
      ...((platRes.data as RideKmRow[]) || []),
      ...((privRes.data as RideKmRow[]) || []),
    ]);
  }, [user]);

  useEffect(() => {
    void loadRidesKm();
    const onRefresh = () => {
      void loadRidesKm();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onRefresh);
    window.addEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onRefresh);
      window.removeEventListener(FINANCES_UPDATED_EVENT, onRefresh);
    };
  }, [loadRidesKm]);

  const odometerInfo = useMemo(
    () => computeOdometerInfo(rideRows, savedState),
    [rideRows, savedState]
  );

  const evaluated = useMemo(
    () =>
      savedState.items.map((item) =>
        evaluateMaintenanceItem(item, odometerInfo.estimatedOdometer, odometerInfo.hasOdometer)
      ),
    [savedState.items, odometerInfo.estimatedOdometer, odometerInfo.hasOdometer]
  );

  const counts = useMemo(() => {
    let crit = 0;
    let warn = 0;
    let ok = 0;
    for (const ev of evaluated) {
      if (ev.level === 'crit') crit += 1;
      else if (ev.level === 'warn') warn += 1;
      else if (ev.level === 'ok') ok += 1;
    }
    return { crit, warn, ok };
  }, [evaluated]);

  const urgentPreview = useMemo(
    () => evaluated.filter((ev) => ev.level === 'crit' || ev.level === 'warn').slice(0, 2),
    [evaluated]
  );

  const totalTtc = useMemo(
    () => (savedState.historique ?? []).reduce((s, h) => s + Number(h.montantTtc || 0), 0),
    [savedState.historique]
  );

  const iconClass =
    counts.crit > 0
      ? 'bg-red-500/15 text-red-500'
      : counts.warn > 0
        ? 'bg-amber-500/15 text-amber-500'
        : counts.ok > 0
          ? 'bg-emerald-500/15 text-emerald-500'
          : 'bg-cyan-500/15 text-cyan-500';

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconClass}`}
          >
            {counts.crit > 0 ? (
              <ShieldAlert className="h-5 w-5" />
            ) : counts.warn > 0 ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <Wrench className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              Entretien &amp; factures véhicule
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {odometerInfo.hasOdometer ? (
                <span className="inline-flex items-center gap-1 font-mono-nums">
                  <Gauge className="h-3.5 w-3.5 text-cyan-500" />
                  {formatNumber(odometerInfo.estimatedOdometer, 0)} km
                </span>
              ) : (
                <span>Compteur non renseigné</span>
              )}
              {totalTtc > 0 && (
                <span className="font-mono-nums">· Frais : {formatEuro(totalTtc)} TTC</span>
              )}
              {counts.crit > 0 && (
                <span className="font-semibold text-red-600 dark:text-red-400">
                  · {counts.crit} dépassé{counts.crit > 1 ? 's' : ''}
                </span>
              )}
              {counts.warn > 0 && (
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  · {counts.warn} bientôt
                </span>
              )}
            </p>
          </div>
        </div>

        {onOpenPage && (
          <button
            type="button"
            onClick={onOpenPage}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 px-3.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap"
          >
            Ouvrir Entretien
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>

      {urgentPreview.length > 0 && (
        <div className="space-y-1.5">
          {urgentPreview.map((ev) => {
            const style = getMaintenanceLevelStyles(ev.level);
            return (
              <div
                key={ev.item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${style.badge}`}
                  >
                    {ev.statusLabel}
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {ev.item.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 font-mono-nums text-[11px]">
                  {ev.remainingKm !== null && (
                    <span className={style.text}>
                      {ev.remainingKm <= 0
                        ? `Dépassé de ${formatNumber(Math.abs(ev.remainingKm), 0)} km`
                        : `Dans ${formatNumber(ev.remainingKm, 0)} km`}
                    </span>
                  )}
                  {ev.remainingDays !== null && (
                    <span className={style.text}>
                      {ev.remainingDays <= 0
                        ? `Échu depuis ${Math.abs(ev.remainingDays)} j`
                        : `Dans ${ev.remainingDays} j`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
