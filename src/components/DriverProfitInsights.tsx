import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Calendar, Clock, MapPin, TrendingUp } from 'lucide-react';
import { FeatureLockCard, UnlockCountdownBadge } from './FeatureLockCard';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import {
  computeDriverProfitInsights,
  InsightsPeriod,
} from '../lib/driverInsights';
import { formatEuro, formatNumber } from '../lib/format';
import { getPrivateDurationMap } from '../lib/privateRideDuration';
import { supabase } from '../lib/supabase';
import { getHourlyTier, getKmTier, TIER_STYLES } from '../lib/thresholds';
import { CourseAnalyse, CoursePlateforme, CoursePrivee } from '../types/vtc';

export const DriverProfitInsights: React.FC = () => {
  const { user } = useAuth();
  const { settings } = useDriverSettings();
  const { isFeatureUnlocked } = useEntitlements();
  const zonesUnlocked = isFeatureUnlocked('stats_zones');

  const [period, setPeriod] = useState<InsightsPeriod>('30j');
  const [subView, setSubView] = useState<'creneaux' | 'zones'>('creneaux');
  const [loading, setLoading] = useState(true);
  const [platCourses, setPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [analyses, setAnalyses] = useState<CourseAnalyse[]>([]);

  const loadInsightsData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [platRes, privRes, analyseRes] = await Promise.all([
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(600),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(600),
        supabase
          .from('course_analyse')
          .select('id, ville_arrivee, cp_arrivee, adresse_arrivee, temps_total_min, created_at')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(600),
      ]);

      setPlatCourses((platRes.data as CoursePlateforme[]) || []);
      setPrivCourses((privRes.data as CoursePrivee[]) || []);
      setAnalyses((analyseRes.data as CourseAnalyse[]) || []);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!zonesUnlocked) return;
    void loadInsightsData();
    const onValidated = () => {
      void loadInsightsData();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onValidated);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onValidated);
    };
  }, [zonesUnlocked, loadInsightsData]);

  const storedPrivDurations = useMemo(
    () => getPrivateDurationMap(user?.id),
    [user?.id, privCourses]
  );

  const insights = useMemo(
    () =>
      computeDriverProfitInsights({
        platCourses,
        privCourses,
        analyses,
        storedPrivDurations,
        period,
      }),
    [platCourses, privCourses, analyses, storedPrivDurations, period]
  );

  const maxSlotScore = Math.max(
    1,
    ...insights.timeSlots.map((s) => (s.count > 0 ? s.avgEuroHeure ?? s.avgEuroKm * 20 : 0))
  );
  const maxDayScore = Math.max(
    1,
    ...insights.weekdays.map((d) => (d.count > 0 ? d.avgEuroHeure ?? d.avgEuroKm * 20 : 0))
  );
  const maxZoneScore = Math.max(
    1,
    ...insights.zones.map((z) => (z.count > 0 ? z.avgEuroHeure ?? z.avgEuroKm * 20 : 0))
  );

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
            <TrendingUp className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Mes créneaux &amp; zones les plus rentables
              </h2>
              <UnlockCountdownBadge feature="stats_zones" />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Statistiques personnelles basées sur vos courses enregistrées (€/h, €/km et CA).
            </p>
          </div>
        </div>

        {zonesUnlocked && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-grid grid-cols-3 gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
              {[
                { id: '30j', label: '30 j' },
                { id: '90j', label: '90 j' },
                { id: 'tout', label: 'Tout' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id as InsightsPeriod)}
                  className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                    period === p.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="inline-grid grid-cols-2 gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
              <button
                type="button"
                onClick={() => setSubView('creneaux')}
                className={`min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  subView === 'creneaux'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Créneaux</span>
              </button>
              <button
                type="button"
                onClick={() => setSubView('zones')}
                className={`min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  subView === 'zones'
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Zones</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {!zonesUnlocked ? (
        <FeatureLockCard feature="stats_zones" compact />
      ) : loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : insights.totalRides === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-6 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Pas encore de courses sur cette période
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Enregistrez ou scannez vos courses avec leur durée et ville d&apos;arrivée pour révéler vos meilleurs créneaux et zones.
          </p>
        </div>
      ) : (
        <>
          {/* 3 Cartes "Meilleur créneau / Meilleur jour / Meilleure zone" */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                <Clock className="h-3.5 w-3.5" />
                <span>Meilleur créneau</span>
              </div>
              {insights.bestTimeSlot ? (
                <>
                  <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {insights.bestTimeSlot.label}
                  </p>
                  <p className="font-mono-nums text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {insights.bestTimeSlot.avgEuroHeure !== null
                      ? `${formatNumber(insights.bestTimeSlot.avgEuroHeure, 1)} €/h · `
                      : ''}
                    {formatNumber(insights.bestTimeSlot.avgEuroKm, 2)} €/km ({insights.bestTimeSlot.count} c.)
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ajoutez des courses horodatées pour calculer vos heures phares.
                </p>
              )}
            </div>

            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                <Calendar className="h-3.5 w-3.5" />
                <span>Meilleur jour</span>
              </div>
              {insights.bestWeekday ? (
                <>
                  <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {insights.bestWeekday.label}
                  </p>
                  <p className="font-mono-nums text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                    {insights.bestWeekday.avgEuroHeure !== null
                      ? `${formatNumber(insights.bestWeekday.avgEuroHeure, 1)} €/h · `
                      : ''}
                    {formatNumber(insights.bestWeekday.avgEuroKm, 2)} €/km ({insights.bestWeekday.count} c.)
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Données insuffisantes</p>
              )}
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <Award className="h-3.5 w-3.5" />
                <span>Zone la plus rentable</span>
              </div>
              {insights.bestZone ? (
                <>
                  <p className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
                    {insights.bestZone.label}
                  </p>
                  <p className="font-mono-nums text-xs font-semibold text-amber-700 dark:text-amber-300">
                    {insights.bestZone.avgEuroHeure !== null
                      ? `${formatNumber(insights.bestZone.avgEuroHeure, 1)} €/h · `
                      : ''}
                    {formatNumber(insights.bestZone.avgEuroKm, 2)} €/km ({insights.bestZone.count} c.)
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Renseignez l&apos;adresse d&apos;arrivée ou scannez en OCR.
                </p>
              )}
            </div>
          </div>

          {subView === 'creneaux' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Créneaux horaires */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Rentabilité par tranche horaire
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {insights.timedRides} course{insights.timedRides > 1 ? 's' : ''} horodatée{insights.timedRides > 1 ? 's' : ''}
                  </span>
                </div>

                {insights.timedRides === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Les courses saisies manuellement sur une date passée n&apos;ont pas d&apos;heure précise. Scannez ou saisissez vos courses le jour même pour voir vos créneaux horaires.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {insights.timeSlots.map((slot) => {
                      const val = slot.avgEuroHeure ?? slot.avgEuroKm * 20;
                      const pct = slot.count > 0 ? Math.max(8, Math.min(100, (val / maxSlotScore) * 100)) : 0;
                      const tier =
                        slot.avgEuroHeure !== null
                          ? getHourlyTier(slot.avgEuroHeure, settings)
                          : getKmTier(slot.avgEuroKm, settings);
                      const style = TIER_STYLES[tier];
                      const isBest = insights.bestTimeSlot?.key === slot.key;

                      return (
                        <div key={slot.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono-nums font-bold text-slate-800 dark:text-slate-100">
                                {slot.label}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {slot.sublabel}
                              </span>
                              {isBest && (
                                <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                  Top
                                </span>
                              )}
                            </div>

                            {slot.count > 0 ? (
                              <div className="flex items-center gap-2 font-mono-nums shrink-0">
                                <span className={`font-bold ${style.text}`}>
                                  {slot.avgEuroHeure !== null
                                    ? `${formatNumber(slot.avgEuroHeure, 1)} €/h`
                                    : `${formatNumber(slot.avgEuroKm, 2)} €/km`}
                                </span>
                                <span className="text-[11px] text-slate-400">({slot.count})</span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                            {slot.count > 0 && (
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${style.bg}`}
                                style={{ width: `${pct}%` }}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Jours de la semaine */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Rentabilité par jour de la semaine
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {insights.totalRides} course{insights.totalRides > 1 ? 's' : ''}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {insights.weekdays.map((day) => {
                    const val = day.avgEuroHeure ?? day.avgEuroKm * 20;
                    const pct = day.count > 0 ? Math.max(8, Math.min(100, (val / maxDayScore) * 100)) : 0;
                    const tier =
                      day.avgEuroHeure !== null
                        ? getHourlyTier(day.avgEuroHeure, settings)
                        : getKmTier(day.avgEuroKm, settings);
                    const style = TIER_STYLES[tier];
                    const isBest = insights.bestWeekday?.key === day.key;

                    return (
                      <div key={day.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {day.label}
                            </span>
                            {isBest && (
                              <span className="rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-600 dark:text-cyan-400">
                                Top
                              </span>
                            )}
                          </div>

                          {day.count > 0 ? (
                            <div className="flex items-center gap-2.5 font-mono-nums shrink-0">
                              <span className={`font-bold ${style.text}`}>
                                {day.avgEuroHeure !== null
                                  ? `${formatNumber(day.avgEuroHeure, 1)} €/h`
                                  : `${formatNumber(day.avgEuroKm, 2)} €/km`}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatEuro(day.totalCa, 0)} · {day.count} c.
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                          {day.count > 0 && (
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${style.bg}`}
                              style={{ width: `${pct}%` }}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/45 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Top villes &amp; zones d&apos;arrivée
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {insights.zonedRides} course{insights.zonedRides > 1 ? 's' : ''} localisée{insights.zonedRides > 1 ? 's' : ''}
                </span>
              </div>

              {insights.zones.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Aucune destination détectée sur cette période. Renseignez l&apos;adresse d&apos;arrivée lors de l&apos;ajout ou utilisez le Scan OCR.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                  {insights.zones.slice(0, 10).map((zone, idx) => {
                    const val = zone.avgEuroHeure ?? zone.avgEuroKm * 20;
                    const pct = Math.max(8, Math.min(100, (val / maxZoneScore) * 100));
                    const kmStyle = TIER_STYLES[getKmTier(zone.avgEuroKm, settings)];
                    const hrStyle =
                      zone.avgEuroHeure !== null
                        ? TIER_STYLES[getHourlyTier(zone.avgEuroHeure, settings)]
                        : kmStyle;

                    return (
                      <div key={zone.key} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-slate-200 dark:bg-slate-800 font-mono-nums text-[10px] font-bold text-slate-700 dark:text-slate-200">
                              {idx + 1}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {zone.label}
                            </span>
                            {zone.sublabel && (
                              <span className="text-[11px] text-slate-400">{zone.sublabel}</span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 font-mono-nums shrink-0">
                            {zone.avgEuroHeure !== null && (
                              <span className={`font-bold ${hrStyle.text}`}>
                                {formatNumber(zone.avgEuroHeure, 1)} €/h
                              </span>
                            )}
                            <span className={`font-semibold ${kmStyle.text}`}>
                              {formatNumber(zone.avgEuroKm, 2)} €/km
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatEuro(zone.totalCa, 0)} · {zone.count} c.
                            </span>
                          </div>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${hrStyle.bg}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};
