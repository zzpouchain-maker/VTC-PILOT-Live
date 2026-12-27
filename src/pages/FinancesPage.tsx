import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  Minus,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { AnnualThresholdsGauge } from '../components/AnnualThresholdsGauge';
import { FeatureLockCard, UnlockCountdownBadge } from '../components/FeatureLockCard';
import { FINANCES_UPDATED_EVENT } from '../components/MonthlyGoalProjection';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { ReceiptScanStrip } from '../components/ReceiptScanStrip';
import { RealCostPerKmCard } from '../components/RealCostPerKmCard';
import { VehicleMaintenanceCard } from '../components/VehicleMaintenanceCard';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { getUrssafRatePct, useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import {
  downloadMonthlyAccountingCsv,
  downloadMonthlyAccountingPdf,
  MonthlyExportData,
} from '../lib/accountingExport';
import { formatDateFr, formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import {
  getPlatformCommissionMap,
  resolvePlatformCommissionPct,
} from '../lib/platformRideCommission';
import { ScannedExpenseReceipt } from '../lib/expenseOcr';
import { supabase } from '../lib/supabase';
import {
  getGoalTier,
  getKmTier,
  getMarginTier,
  getResteTier,
  TIER_STYLES,
} from '../lib/thresholds';
import {
  computeMonthlyDeductibleTva,
  evaluateTvaRecoveryEligibility,
  findDeductibleForExpense,
  generateTvaEntryId,
  isMicroFiscalStatus,
  roundEuro2,
  TVA_RATE_OPTIONS,
} from '../lib/tvaDeductible';
import {
  AppTab,
  ChargeFixe,
  CoursePlateforme,
  CoursePrivee,
  DeductibleTvaEntry,
  DepensePonctuelle,
  DriverSettings,
} from '../types/vtc';

interface MonthWeeklyCa {
  label: string;
  rangeLabel: string;
  ca_semaine: number;
  km_semaine: number;
  nb_courses: number;
}

interface ResolvedFixedCharge {
  active: ChargeFixe;
  allVersions: ChargeFixe[];
  isInherited: boolean;
}

interface MonthMetrics {
  caPlateforme: number;
  caClientPlateforme: number;
  commissionPlateforme: number;
  caPrive: number;
  caTotal: number;
  kmMois: number;
  coutCarburant: number;
  totalFixes: number;
  totalPonctuelles: number;
  tvaPlateforme: number;
  tvaPrivee: number;
  tvaAReverser: number;
  totalCharges: number;
  margeNette: number;
  nbCourses: number;
  joursTravailles: number;
  moyenneJour: number;
  meilleureJournee: number;
  dateMeilleureJournee: string | null;
  meilleureSemaine: number;
  weeklyCa: MonthWeeklyCa[];
}

function parseLocalDate(rawDate: string | undefined | null): Date | null {
  if (!rawDate) return null;
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function toLocalDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isDateInMonth(
  rawDate: string | undefined | null,
  year: number,
  month: number,
  maxDay?: number
): boolean {
  const parsed = parseLocalDate(rawDate);
  if (!parsed) return false;
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month) return false;
  if (maxDay !== undefined && parsed.getDate() > maxDay) return false;
  return true;
}

function normalizeChargeKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}

function toIsoDateInput(rawDate: string | undefined | null): string {
  const parsed = parseLocalDate(rawDate);
  if (!parsed) return todayIsoDate();
  return toLocalDateKey(parsed);
}

function defaultDateForMonth(year: number, month: number): string {
  const now = new Date();
  if (now.getFullYear() === year && now.getMonth() === month) {
    return todayIsoDate();
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month + 1)}-01`;
}

function resolveFixedChargesForMonth(
  fixes: ChargeFixe[],
  year: number,
  month: number
): ResolvedFixedCharge[] {
  const groups = new Map<string, ChargeFixe[]>();
  for (const item of fixes) {
    const key = normalizeChargeKey(item.nom || '') || item.id;
    const arr = groups.get(key) || [];
    arr.push(item);
    groups.set(key, arr);
  }

  const resolved: ResolvedFixedCharge[] = [];
  for (const groupItems of groups.values()) {
    const allVersions = [...groupItems].sort((a, b) => {
      const da = parseLocalDate(a.date_charge)?.getTime() ?? 0;
      const db = parseLocalDate(b.date_charge)?.getTime() ?? 0;
      if (da !== db) return da - db;
      const ca = a.created_at ? new Date(a.created_at).getTime() : 0;
      const cb = b.created_at ? new Date(b.created_at).getTime() : 0;
      return ca - cb;
    });

    const eligible = allVersions.filter((c) => {
      const d = parseLocalDate(c.date_charge);
      if (!d) return false;
      return d.getFullYear() < year || (d.getFullYear() === year && d.getMonth() <= month);
    });

    if (eligible.length === 0) continue;

    const active = eligible[eligible.length - 1];
    const activeDate = parseLocalDate(active.date_charge);
    const isInherited =
      !activeDate || activeDate.getFullYear() !== year || activeDate.getMonth() !== month;

    resolved.push({
      active,
      allVersions,
      isInherited,
    });
  }

  resolved.sort((a, b) => {
    const da = parseLocalDate(a.active.date_charge)?.getTime() ?? 0;
    const db = parseLocalDate(b.active.date_charge)?.getTime() ?? 0;
    return db - da;
  });

  return resolved;
}

function getTwoMonthQueryWindow(selectedMonth: Date) {
  const selYear = selectedMonth.getFullYear();
  const selMonth = selectedMonth.getMonth();
  // Pad +/- 2 days around prevMonth start .. selectedMonth end to avoid UTC offset issues
  const queryStart = new Date(selYear, selMonth - 1, -1);
  const queryEnd = new Date(selYear, selMonth + 1, 2);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    startIso: `${queryStart.getFullYear()}-${pad(queryStart.getMonth() + 1)}-${pad(queryStart.getDate())}T00:00:00`,
    endIso: `${queryEnd.getFullYear()}-${pad(queryEnd.getMonth() + 1)}-${pad(queryEnd.getDate())}T23:59:59`,
  };
}

function buildMonthWeeks(year: number, month: number): Array<{ startDay: number; endDay: number; label: string; rangeLabel: string }> {
  const lastDay = new Date(year, month + 1, 0).getDate();
  const shortMonth = new Date(year, month, 1).toLocaleDateString('fr-FR', { month: 'short' });
  const weeks: Array<{ startDay: number; endDay: number; label: string; rangeLabel: string }> = [];

  let startDay = 1;
  let weekIdx = 1;
  while (startDay <= lastDay) {
    const startDate = new Date(year, month, startDay);
    // JS getDay(): 0 = Sunday, 1 = Monday ... 6 = Saturday
    const dayOfWeek = startDate.getDay();
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const endDay = Math.min(lastDay, startDay + daysUntilSunday);

    const rangeLabel =
      startDay === endDay
        ? `${startDay} ${shortMonth}`
        : `${startDay}–${endDay} ${shortMonth}`;

    weeks.push({
      startDay,
      endDay,
      label: `Sem. ${weekIdx}`,
      rangeLabel,
    });
    startDay = endDay + 1;
    weekIdx += 1;
  }

  return weeks;
}

function computeMonthMetrics(
  year: number,
  month: number,
  platCourses: CoursePlateforme[],
  privCourses: CoursePrivee[],
  fixes: ChargeFixe[],
  ponctuelles: DepensePonctuelle[],
  settings: DriverSettings,
  getCommissionForPlatform: (platform: string) => number,
  storedPlatCommissions: Record<string, number>,
  maxDay?: number
): MonthMetrics {
  const monthPlat = platCourses.filter((c) => isDateInMonth(c.date_course, year, month, maxDay));
  const monthPriv = privCourses.filter((c) => isDateInMonth(c.date_course, year, month, maxDay));
  const resolvedFixes = resolveFixedChargesForMonth(fixes, year, month);
  const monthPonctuelles = ponctuelles.filter((d) =>
    isDateInMonth(d.date_depense, year, month, maxDay)
  );

  let caPlateforme = 0;
  let caClientPlateforme = 0;
  let tvaPlateforme = 0;
  let caPrive = 0;
  let tvaPrivee = 0;
  let kmMois = 0;
  let coutCarburant = 0;

  const dailyTotals = new Map<string, number>();
  const weekBuckets = buildMonthWeeks(year, month).map((w) => ({
    ...w,
    ca_semaine: 0,
    km_semaine: 0,
    nb_courses: 0,
  }));

  const recordRide = (dateStr: string, ca: number, km: number, conso?: number | null, prixCarb?: number | null) => {
    const d = parseLocalDate(dateStr);
    if (!d) return;
    kmMois += km;
    const c = conso && conso > 0 ? conso : settings.consommation;
    const p = prixCarb && prixCarb > 0 ? prixCarb : settings.prixCarburant;
    coutCarburant += (km * c * p) / 100;

    const key = toLocalDateKey(d);
    dailyTotals.set(key, (dailyTotals.get(key) || 0) + ca);

    const dayNum = d.getDate();
    const bucket = weekBuckets.find((w) => dayNum >= w.startDay && dayNum <= w.endDay);
    if (bucket) {
      bucket.ca_semaine += ca;
      bucket.km_semaine += km;
      bucket.nb_courses += 1;
    }
  };

  const applyTva = settings.tvaApplicable !== false;

  for (const c of monthPlat) {
    const ca = Number(c.ca_brut || 0);
    const km = Number(c.kilometres || 0);
    const commPct = resolvePlatformCommissionPct(
      c,
      storedPlatCommissions,
      getCommissionForPlatform
    );
    // Montant perçu chauffeur = Total course client * (1 - commission%)
    const clientTotal = commPct < 100 ? ca / (1 - commPct / 100) : ca;
    caPlateforme += ca;
    caClientPlateforme += clientTotal;
    if (applyTva) {
      tvaPlateforme += clientTotal * 0.10;
    }
    recordRide(c.date_course, ca, km, c.consommation, c.prix_carburant);
  }

  for (const c of monthPriv) {
    const ca = Number(c.montant_ttc || 0);
    const km = Number(c.kilometres || 0);
    caPrive += ca;
    if (applyTva) {
      tvaPrivee += ca * 0.10;
    }
    recordRide(c.date_course, ca, km, c.consommation, c.prix_carburant);
  }

  const caTotal = caPlateforme + caPrive;
  const commissionPlateforme = Math.max(0, caClientPlateforme - caPlateforme);
  const tvaAReverser = applyTva ? tvaPlateforme + tvaPrivee : 0;
  const totalFixes = resolvedFixes.reduce((acc, item) => acc + Number(item.active.montant || 0), 0);
  const totalPonctuelles = monthPonctuelles.reduce((acc, d) => acc + Number(d.montant || 0), 0);
  const totalCharges = totalFixes + totalPonctuelles + coutCarburant + tvaAReverser;
  const margeNette = caTotal - totalCharges;

  const joursTravailles = dailyTotals.size;
  const moyenneJour = joursTravailles > 0 ? caTotal / joursTravailles : 0;

  let meilleureJournee = 0;
  let dateMeilleureJournee: string | null = null;
  for (const [dateKey, total] of dailyTotals.entries()) {
    if (total > meilleureJournee) {
      meilleureJournee = total;
      dateMeilleureJournee = dateKey;
    }
  }

  const meilleureSemaine = weekBuckets.reduce((max, w) => Math.max(max, w.ca_semaine), 0);

  return {
    caPlateforme,
    caClientPlateforme,
    commissionPlateforme,
    caPrive,
    caTotal,
    kmMois,
    coutCarburant,
    totalFixes,
    totalPonctuelles,
    tvaPlateforme,
    tvaPrivee,
    tvaAReverser,
    totalCharges,
    margeNette,
    nbCourses: monthPlat.length + monthPriv.length,
    joursTravailles,
    moyenneJour,
    meilleureJournee,
    dateMeilleureJournee,
    meilleureSemaine,
    weeklyCa: weekBuckets,
  };
}

function getComparisonDelta(current: number, previous: number) {
  const diff = current - previous;
  let pct: number | null = null;
  if (Math.abs(previous) > 0.001) {
    pct = (diff / Math.abs(previous)) * 100;
  } else if (Math.abs(current) > 0.001) {
    pct = current > 0 ? 100 : -100;
  }

  const tier: 'vert' | 'jaune' | 'rouge' =
    diff > 0.001 ? 'vert' : diff < -0.001 ? 'rouge' : 'jaune';

  return { diff, pct, tier };
}

interface FinancesPageProps {
  onNavigate?: (tab: AppTab) => void;
}

export const FinancesPage: React.FC<FinancesPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const { settings, updateSettings, getCommissionForPlatform } = useDriverSettings();
  const { isFeatureUnlocked } = useEntitlements();
  const financesUnlocked = isFeatureUnlocked('finances_compta');
  const comparatifUnlocked = isFeatureUnlocked('finances_comparatif');
  const exportUnlocked = isFeatureUnlocked('finances_export');
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<'dashboard' | 'synthese' | 'charges'>('dashboard');
  const [loading, setLoading] = useState(true);

  const [selectedMonth, setSelectedMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [platCourses, setPlatCourses] = useState<CoursePlateforme[]>([]);
  const [privCourses, setPrivCourses] = useState<CoursePrivee[]>([]);
  const [chargesFixes, setChargesFixes] = useState<ChargeFixe[]>([]);
  const [depensesPonctuelles, setDepensesPonctuelles] = useState<DepensePonctuelle[]>([]);

  // Desired salary input synced with DriverSettings
  const [salaireInput, setSalaireInput] = useState<string>(() =>
    settings.salaireSouhaite > 0 ? String(settings.salaireSouhaite) : ''
  );

  useEffect(() => {
    const currentNum = parseFloat(salaireInput.replace(',', '.'));
    const normalizedInput = Number.isFinite(currentNum) ? currentNum : 0;
    if (normalizedInput !== settings.salaireSouhaite) {
      setSalaireInput(settings.salaireSouhaite > 0 ? String(settings.salaireSouhaite) : '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.salaireSouhaite]);

  // Add charge modal
  const [modalType, setModalType] = useState<'fixe' | 'ponctuelle' | null>(null);
  const [chargeLabel, setChargeLabel] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [chargeHt, setChargeHt] = useState('');
  const [chargeTvaPct, setChargeTvaPct] = useState<number>(20);
  const [chargeLastEdited, setChargeLastEdited] = useState<'ht' | 'ttc'>('ttc');
  const [chargeBasis, setChargeBasis] = useState<'HT' | 'TTC'>('TTC');
  const [chargeDate, setChargeDate] = useState(todayIsoDate());
  const [saving, setSaving] = useState(false);

  // Edit / Delete fixed charge modals
  const [editingFixe, setEditingFixe] = useState<ResolvedFixedCharge | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editHt, setEditHt] = useState('');
  const [editTvaPct, setEditTvaPct] = useState<number>(0);
  const [editLastEdited, setEditLastEdited] = useState<'ht' | 'ttc'>('ttc');
  const [editBasis, setEditBasis] = useState<'HT' | 'TTC'>('TTC');
  const [editDate, setEditDate] = useState(todayIsoDate());
  const [deletingFixe, setDeletingFixe] = useState<ResolvedFixedCharge | null>(null);
  const [showTvaInfo, setShowTvaInfo] = useState(false);
  const [annualCaForTva, setAnnualCaForTva] = useState(0);

  const isTvaActive = settings.tvaApplicable !== false;
  const isMicroStatus = isMicroFiscalStatus(settings.statutFiscal);
  const defaultChargeBasis: 'HT' | 'TTC' = !isMicroStatus && isTvaActive ? 'HT' : 'TTC';

  const loadFinances = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const { startIso, endIso } = getTwoMonthQueryWindow(selectedMonth);

    try {
      const [platRes, privRes, fixRes, poncRes] = await Promise.all([
        supabase
          .from('courses')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .order('date_course', { ascending: false })
          .limit(2000),
        supabase
          .from('courses_prives')
          .select('*')
          .eq('user_id', user.id)
          .gte('date_course', startIso)
          .lte('date_course', endIso)
          .order('date_course', { ascending: false })
          .limit(2000),
        supabase
          .from('charges_fixes')
          .select('*')
          .eq('user_id', user.id)
          .order('date_charge', { ascending: false }),
        supabase
          .from('depense_ponctuelle')
          .select('*')
          .eq('user_id', user.id)
          .order('date_depense', { ascending: false }),
      ]);

      setPlatCourses((platRes.data as CoursePlateforme[]) || []);
      setPrivCourses((privRes.data as CoursePrivee[]) || []);
      setChargesFixes((fixRes.data as ChargeFixe[]) || []);
      setDepensesPonctuelles((poncRes.data as DepensePonctuelle[]) || []);

      if (isMicroStatus) {
        const y = selectedMonth.getFullYear();
        const yearStart = `${y}-01-01T00:00:00`;
        const yearEnd = `${y}-12-31T23:59:59`;
        const [yPlat, yPriv] = await Promise.all([
          supabase
            .from('courses')
            .select('ca_brut')
            .eq('user_id', user.id)
            .gte('date_course', yearStart)
            .lte('date_course', yearEnd)
            .limit(5000),
          supabase
            .from('courses_prives')
            .select('montant_ttc')
            .eq('user_id', user.id)
            .gte('date_course', yearStart)
            .lte('date_course', yearEnd)
            .limit(5000),
        ]);
        const sumPlat = (yPlat.data ?? []).reduce((s, r) => s + Number(r.ca_brut || 0), 0);
        const sumPriv = (yPriv.data ?? []).reduce((s, r) => s + Number(r.montant_ttc || 0), 0);
        setAnnualCaForTva(sumPlat + sumPriv);
      } else {
        setAnnualCaForTva(0);
      }
    } finally {
      setLoading(false);
    }
  }, [user, selectedMonth, isMicroStatus]);

  useEffect(() => {
    loadFinances();
    const onValidated = () => {
      loadFinances();
    };
    window.addEventListener(COURSE_VALIDATED_EVENT, onValidated);
    return () => {
      window.removeEventListener(COURSE_VALIDATED_EVENT, onValidated);
    };
  }, [loadFinances]);

  const handleChargeHtChange = (val: string) => {
    setChargeHt(val);
    setChargeLastEdited('ht');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setChargeAmount('');
      return;
    }
    setChargeAmount(roundEuro2(num * (1 + chargeTvaPct / 100)).toFixed(2));
  };

  const handleChargeTtcChange = (val: string) => {
    setChargeAmount(val);
    setChargeLastEdited('ttc');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setChargeHt('');
      return;
    }
    setChargeHt(roundEuro2(num / (1 + chargeTvaPct / 100)).toFixed(2));
  };

  const handleChargeTvaPctChange = (pct: number) => {
    setChargeTvaPct(pct);
    if (chargeLastEdited === 'ht') {
      const num = Number(chargeHt);
      if (chargeHt.trim() && Number.isFinite(num) && num >= 0) {
        setChargeAmount(roundEuro2(num * (1 + pct / 100)).toFixed(2));
      }
    } else {
      const num = Number(chargeAmount);
      if (chargeAmount.trim() && Number.isFinite(num) && num >= 0) {
        setChargeHt(roundEuro2(num / (1 + pct / 100)).toFixed(2));
      }
    }
  };

  const handleEditHtChange = (val: string) => {
    setEditHt(val);
    setEditLastEdited('ht');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setEditAmount('');
      return;
    }
    setEditAmount(roundEuro2(num * (1 + editTvaPct / 100)).toFixed(2));
  };

  const handleEditTtcChange = (val: string) => {
    setEditAmount(val);
    setEditLastEdited('ttc');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setEditHt('');
      return;
    }
    setEditHt(roundEuro2(num / (1 + editTvaPct / 100)).toFixed(2));
  };

  const handleEditTvaPctChange = (pct: number) => {
    setEditTvaPct(pct);
    if (editLastEdited === 'ht') {
      const num = Number(editHt);
      if (editHt.trim() && Number.isFinite(num) && num >= 0) {
        setEditAmount(roundEuro2(num * (1 + pct / 100)).toFixed(2));
      }
    } else {
      const num = Number(editAmount);
      if (editAmount.trim() && Number.isFinite(num) && num >= 0) {
        setEditHt(roundEuro2(num / (1 + pct / 100)).toFixed(2));
      }
    }
  };

  const upsertDeductibleEntry = (entry: Omit<DeductibleTvaEntry, 'id'>) => {
    const existing = settings.tvaDeductibleEntries ?? [];
    const filtered = entry.linkedExpenseId
      ? existing.filter((e) => e.linkedExpenseId !== entry.linkedExpenseId)
      : existing;
    const next: DeductibleTvaEntry[] =
      entry.montantTva > 0
        ? [{ id: generateTvaEntryId(), ...entry }, ...filtered]
        : filtered;
    updateSettings({ tvaDeductibleEntries: next });
  };

  const removeDeductibleEntriesByExpenseIds = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const existing = settings.tvaDeductibleEntries ?? [];
    const next = existing.filter((e) => !e.linkedExpenseId || !idSet.has(e.linkedExpenseId));
    if (next.length !== existing.length) {
      updateSettings({ tvaDeductibleEntries: next });
    }
  };

  const handleAddCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !modalType) return;
    setSaving(true);
    try {
      const safeDate = chargeDate || todayIsoDate();
      const parsedDate = new Date(`${safeDate}T12:00:00`);
      const isoDate = Number.isNaN(parsedDate.getTime())
        ? new Date().toISOString()
        : parsedDate.toISOString();
      const amtTtc = roundEuro2(Math.max(0, Number(chargeAmount) || 0));
      const amtHt = roundEuro2(
        chargeHt.trim() ? Math.max(0, Number(chargeHt) || 0) : amtTtc / (1 + chargeTvaPct / 100)
      );
      const amtTva = roundEuro2(Math.max(0, amtTtc - amtHt));
      const storedAmount = chargeBasis === 'HT' ? amtHt : amtTtc;
      let insertedId: string | null = null;

      if (modalType === 'fixe') {
        const { data: insData } = await supabase
          .from('charges_fixes')
          .insert({
            user_id: user.id,
            nom: chargeLabel.trim(),
            montant: storedAmount,
            date_charge: isoDate,
          })
          .select('id')
          .single();
        insertedId = insData?.id ? String(insData.id) : null;
      } else {
        const { data: insData } = await supabase
          .from('depense_ponctuelle')
          .insert({
            user_id: user.id,
            libelle: chargeLabel.trim(),
            montant: storedAmount,
            date_depense: isoDate,
          })
          .select('id')
          .single();
        insertedId = insData?.id ? String(insData.id) : null;
      }

      if (insertedId && amtTva > 0) {
        upsertDeductibleEntry({
          sourceType: modalType,
          linkedExpenseId: insertedId,
          label: chargeLabel.trim(),
          date: safeDate,
          montantHt: amtHt,
          tvaPct: chargeTvaPct,
          montantTva: amtTva,
          montantTtc: amtTtc,
        });
      }

      setModalType(null);
      setChargeLabel('');
      setChargeAmount('');
      setChargeHt('');
      loadFinances();
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditFixe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingFixe) return;
    setSaving(true);
    try {
      const nextNom = editLabel.trim() || editingFixe.active.nom;
      const amtTtc = roundEuro2(Math.max(0, Number(editAmount) || 0));
      const amtHt = roundEuro2(
        editHt.trim() ? Math.max(0, Number(editHt) || 0) : amtTtc / (1 + editTvaPct / 100)
      );
      const amtTva = roundEuro2(Math.max(0, amtTtc - amtHt));
      const nextMontant = editBasis === 'HT' ? amtHt : amtTtc;
      const safeEditDate = editDate || todayIsoDate();
      const targetParsed = parseLocalDate(safeEditDate);
      const parsedEditDate = new Date(`${safeEditDate}T12:00:00`);
      const isoDate = Number.isNaN(parsedEditDate.getTime())
        ? new Date().toISOString()
        : parsedEditDate.toISOString();

      // If the user renamed the fixed charge, keep the whole version series grouped under the same name
      if (normalizeChargeKey(nextNom) !== normalizeChargeKey(editingFixe.active.nom)) {
        const ids = editingFixe.allVersions.map((v) => v.id);
        await supabase
          .from('charges_fixes')
          .update({ nom: nextNom })
          .in('id', ids)
          .eq('user_id', user.id);
      }

      const existingInTargetMonth = targetParsed
        ? editingFixe.allVersions.find((v) => {
            const vd = parseLocalDate(v.date_charge);
            return (
              vd &&
              vd.getFullYear() === targetParsed.getFullYear() &&
              vd.getMonth() === targetParsed.getMonth()
            );
          })
        : null;

      let targetRowId: string | null = null;
      if (existingInTargetMonth) {
        await supabase
          .from('charges_fixes')
          .update({
            nom: nextNom,
            montant: nextMontant,
            date_charge: isoDate,
          })
          .eq('id', existingInTargetMonth.id)
          .eq('user_id', user.id);
        targetRowId = existingInTargetMonth.id;
      } else {
        const { data: insData } = await supabase
          .from('charges_fixes')
          .insert({
            user_id: user.id,
            nom: nextNom,
            montant: nextMontant,
            date_charge: isoDate,
          })
          .select('id')
          .single();
        targetRowId = insData?.id ? String(insData.id) : null;
      }

      if (targetRowId) {
        upsertDeductibleEntry({
          sourceType: 'fixe',
          linkedExpenseId: targetRowId,
          label: nextNom,
          date: safeEditDate,
          montantHt: amtHt,
          tvaPct: editTvaPct,
          montantTva: amtTva,
          montantTtc: amtTtc,
        });
      }

      setEditingFixe(null);
      loadFinances();
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFixeVersion = async (id: string) => {
    if (!user) return;
    setSaving(true);
    try {
      await supabase.from('charges_fixes').delete().eq('id', id).eq('user_id', user.id);
      removeDeductibleEntriesByExpenseIds([id]);
      setDeletingFixe(null);
      loadFinances();
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFixeSeries = async (versions: ChargeFixe[]) => {
    if (!user || versions.length === 0) return;
    setSaving(true);
    try {
      const ids = versions.map((v) => v.id);
      await supabase
        .from('charges_fixes')
        .delete()
        .in('id', ids)
        .eq('user_id', user.id);
      removeDeductibleEntriesByExpenseIds(ids);
      setDeletingFixe(null);
      loadFinances();
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePonctuelle = async (id: string) => {
    if (!user) return;
    await supabase.from('depense_ponctuelle').delete().eq('id', id).eq('user_id', user.id);
    removeDeductibleEntriesByExpenseIds([id]);
    loadFinances();
    window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
  };

  const now = new Date();
  const isCurrentMonth =
    selectedMonth.getFullYear() === now.getFullYear() &&
    selectedMonth.getMonth() === now.getMonth();

  const selYear = selectedMonth.getFullYear();
  const selMonth = selectedMonth.getMonth();

  const prevMonthDate = useMemo(
    () => new Date(selYear, selMonth - 1, 1),
    [selYear, selMonth]
  );
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();

  const monthLabel = selectedMonth.toLocaleDateString('fr-FR', {
    month: 'long',
    year: 'numeric',
  });
  const prevMonthLabel = prevMonthDate.toLocaleDateString('fr-FR', {
    month: 'long',
    year: 'numeric',
  });

  const resolvedMonthFixes = useMemo(
    () => resolveFixedChargesForMonth(chargesFixes, selYear, selMonth),
    [chargesFixes, selYear, selMonth]
  );

  const monthPonctuelles = useMemo(
    () => depensesPonctuelles.filter((d) => isDateInMonth(d.date_depense, selYear, selMonth)),
    [depensesPonctuelles, selYear, selMonth]
  );

  const storedPlatCommissions = useMemo(
    () => getPlatformCommissionMap(user?.id),
    [user?.id, platCourses]
  );

  const currMetrics = useMemo(
    () =>
      computeMonthMetrics(
        selYear,
        selMonth,
        platCourses,
        privCourses,
        chargesFixes,
        depensesPonctuelles,
        settings,
        getCommissionForPlatform,
        storedPlatCommissions
      ),
    [
      selYear,
      selMonth,
      platCourses,
      privCourses,
      chargesFixes,
      depensesPonctuelles,
      settings,
      getCommissionForPlatform,
      storedPlatCommissions,
    ]
  );

  const todayDay = now.getDate();
  const currCutoffDay = isCurrentMonth ? todayDay : undefined;
  const prevMonthDays = new Date(prevYear, prevMonth + 1, 0).getDate();
  const prevCutoffDay = isCurrentMonth ? Math.min(todayDay, prevMonthDays) : undefined;

  const currShortMonth = selectedMonth.toLocaleDateString('fr-FR', { month: 'short' });
  const prevShortMonth = prevMonthDate.toLocaleDateString('fr-FR', { month: 'short' });
  const currCompPeriodLabel = isCurrentMonth
    ? currCutoffDay === 1
      ? `1er ${currShortMonth}`
      : `1–${currCutoffDay} ${currShortMonth}`
    : monthLabel;
  const prevCompPeriodLabel = isCurrentMonth
    ? prevCutoffDay === 1
      ? `1er ${prevShortMonth}`
      : `1–${prevCutoffDay} ${prevShortMonth}`
    : prevMonthLabel;

  const currCompMetrics = useMemo(
    () =>
      currCutoffDay === undefined
        ? currMetrics
        : computeMonthMetrics(
            selYear,
            selMonth,
            platCourses,
            privCourses,
            chargesFixes,
            depensesPonctuelles,
            settings,
            getCommissionForPlatform,
            storedPlatCommissions,
            currCutoffDay
          ),
    [
      currCutoffDay,
      currMetrics,
      selYear,
      selMonth,
      platCourses,
      privCourses,
      chargesFixes,
      depensesPonctuelles,
      settings,
      getCommissionForPlatform,
      storedPlatCommissions,
    ]
  );

  const prevMetrics = useMemo(
    () =>
      computeMonthMetrics(
        prevYear,
        prevMonth,
        platCourses,
        privCourses,
        chargesFixes,
        depensesPonctuelles,
        settings,
        getCommissionForPlatform,
        storedPlatCommissions,
        prevCutoffDay
      ),
    [
      prevYear,
      prevMonth,
      platCourses,
      privCourses,
      chargesFixes,
      depensesPonctuelles,
      settings,
      getCommissionForPlatform,
      storedPlatCommissions,
      prevCutoffDay,
    ]
  );

  const {
    caPlateforme,
    caClientPlateforme,
    commissionPlateforme,
    caPrive,
    caTotal,
    kmMois,
    coutCarburant,
    totalFixes,
    totalPonctuelles,
    tvaPlateforme,
    tvaPrivee,
    tvaAReverser: tvaCollectee,
    totalCharges: totalChargesBrutes,
    margeNette: margeNetteBrute,
    weeklyCa,
  } = currMetrics;

  const tvaEligibility = useMemo(
    () => evaluateTvaRecoveryEligibility(settings.statutFiscal, isTvaActive, annualCaForTva),
    [settings.statutFiscal, isTvaActive, annualCaForTva]
  );
  const deductibleStats = useMemo(
    () => computeMonthlyDeductibleTva(settings.tvaDeductibleEntries, selYear, selMonth),
    [settings.tvaDeductibleEntries, selYear, selMonth]
  );
  const tvaDeductibleMois = tvaEligibility.canRecover ? deductibleStats.total : 0;
  const tvaAReverser = isTvaActive ? Math.max(0, roundEuro2(tvaCollectee - tvaDeductibleMois)) : 0;
  const creditTvaMois = isTvaActive ? Math.max(0, roundEuro2(tvaDeductibleMois - tvaCollectee)) : 0;
  const tvaDeductibleOffset = Math.min(tvaCollectee, tvaDeductibleMois);
  const totalCharges = Math.max(0, totalChargesBrutes - tvaDeductibleOffset);
  const margeNette = margeNetteBrute + tvaDeductibleOffset;

  const maxWeeklyCa = Math.max(1, ...weeklyCa.map((w) => w.ca_semaine));

  // Desired salary & URSSAF calculation
  const salaireSouhaite = Math.max(0, Number(settings.salaireSouhaite || 0));
  const tauxUrssaf = Math.max(0, Number(settings.tauxCotisationSociete || 0));
  const urssafEstimee = salaireSouhaite * (tauxUrssaf / 100);
  const resteAvantUrssaf = margeNette - salaireSouhaite;
  const resteApresUrssafSeul = margeNette - urssafEstimee;
  const resteApresUrssaf = resteAvantUrssaf - urssafEstimee;

  const margeTier = getMarginTier(margeNette, caTotal);
  const margeCompTier = getMarginTier(currCompMetrics.margeNette, currCompMetrics.caTotal);
  const resteAvantUrssafTier = getResteTier(resteAvantUrssaf, margeNette);
  const resteApresUrssafSeulTier = getResteTier(resteApresUrssafSeul, margeNette);
  const resteTier = getResteTier(resteApresUrssaf, margeNette);

  // Comparisons vs previous month at same date (1..N vs 1..N when current month)
  const compCaBrut = getComparisonDelta(currCompMetrics.caTotal, prevMetrics.caTotal);
  const compMargeNette = getComparisonDelta(currCompMetrics.margeNette, prevMetrics.margeNette);
  const compKm = getComparisonDelta(currCompMetrics.kmMois, prevMetrics.kmMois);
  const compMoyJour = getComparisonDelta(currCompMetrics.moyenneJour, prevMetrics.moyenneJour);
  const compJours = getComparisonDelta(currCompMetrics.joursTravailles, prevMetrics.joursTravailles);
  const compBestDay = getComparisonDelta(
    currCompMetrics.meilleureJournee,
    prevMetrics.meilleureJournee
  );
  const compBestWeek = getComparisonDelta(
    currCompMetrics.meilleureSemaine,
    prevMetrics.meilleureSemaine
  );

  const handleSalaireChange = (raw: string) => {
    setSalaireInput(raw);
    const cleaned = raw.replace(',', '.');
    const parsed = parseFloat(cleaned);
    updateSettings({
      salaireSouhaite: Number.isNaN(parsed) || parsed < 0 ? 0 : parsed,
    });
  };

  const handleToggleAcre = () => {
    const nextAcre = !settings.acre;
    const nextRate = getUrssafRatePct(
      settings.statutFiscal,
      nextAcre,
      settings.tauxCotisationSociete
    );
    updateSettings({
      acre: nextAcre,
      tauxCotisationSociete: nextRate,
    });
  };

  const renderDeltaBadge = (
    comp: { diff: number; pct: number | null; tier: 'vert' | 'jaune' | 'rouge' },
    formattedDiff: string
  ) => {
    const style = TIER_STYLES[comp.tier];
    const isUp = comp.diff > 0.001;
    const isDown = comp.diff < -0.001;
    const sign = isUp ? '+' : '';
    const pctText =
      comp.pct != null ? `${comp.pct > 0 ? '+' : ''}${formatNumber(comp.pct, 1)}%` : null;

    return (
      <span
        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono-nums text-[11px] font-bold whitespace-nowrap ${style.softBg} ${style.border} ${style.text}`}
      >
        {isUp ? (
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        ) : isDown ? (
          <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Minus className="h-3 w-3 shrink-0" />
        )}
        <span>
          {sign}
          {formattedDiff}
        </span>
        {pctText && <span className="opacity-85">({pctText})</span>}
      </span>
    );
  };

  const renderMargeNetteSection = () => (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl ${TIER_STYLES[margeTier].softBg}`}
          >
            <Banknote className={`h-5 w-5 ${TIER_STYLES[margeTier].text}`} />
          </div>
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white uppercase">
              Marge nette
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revenu net réel après charges ({monthLabel})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 px-2.5 py-1">
            <button
              type="button"
              onClick={() => setShowTvaInfo((v) => !v)}
              aria-label="Info TVA applicable"
              aria-expanded={showTvaInfo}
              title="Activez cette option si votre entreprise collecte et reverse de la TVA (EURL, SASU, SARL... toujours activé). Micro-entreprises : activez uniquement si vous avez dépassé le seuil de franchise de 36 800 € ou 39 100 € en seuil majoré."
              className="inline-flex h-5 w-5 items-center justify-center rounded-full text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/15"
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              TVA
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={isTvaActive}
              onClick={() => updateSettings({ tvaApplicable: !isTvaActive })}
              className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                isTvaActive
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              {isTvaActive ? 'ON' : 'OFF'}
            </button>
          </div>

          <span
            className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold ${TIER_STYLES[margeTier].softBg} ${TIER_STYLES[margeTier].border} ${TIER_STYLES[margeTier].text}`}
          >
            {TIER_STYLES[margeTier].label}
          </span>
        </div>
      </div>

      {showTvaInfo && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200">
          Activez cette option si votre entreprise collecte et reverse de la TVA (EURL, SASU,
          SARL... toujours activé). Micro-entreprises : activez uniquement si vous avez dépassé le
          seuil de franchise de 36 800 € ou 39 100 € en seuil majoré. Si activée, l&apos;application
          déduit automatiquement les 10 % de TVA collectée pour vos courses pour calculer votre
          chiffre d&apos;affaires réel hors taxe.
        </div>
      )}

      {/* REVENUS */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/55 p-4 sm:p-5 flex flex-col justify-between space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-emerald-500" />
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Revenus
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 capitalize">
            {monthLabel}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-4 border-y border-slate-200/80 dark:border-slate-800 py-3.5">
          <div>
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Revenu Net
            </span>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isTvaActive
                ? 'Après charges, carburant et TVA à reverser'
                : 'Après charges et carburant (TVA non applicable)'}
            </p>
          </div>
          <span
            className={`font-mono-nums text-2xl sm:text-3xl font-bold ${TIER_STYLES[margeTier].text}`}
          >
            {formatEuro(margeNette)}
          </span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-white dark:bg-[#111C33] border border-slate-200/70 dark:border-slate-800 px-3 py-2.5">
            <dt className="text-slate-500 dark:text-slate-400">CA Brut perçu</dt>
            <dd className="mt-1 font-mono-nums text-sm font-bold text-slate-900 dark:text-white">
              {formatEuro(caTotal)}
            </dd>
          </div>
          <div className="rounded-xl bg-white dark:bg-[#111C33] border border-slate-200/70 dark:border-slate-800 px-3 py-2.5">
            <dt className="text-slate-500 dark:text-slate-400">
              {isTvaActive ? 'Total charges (incl. TVA)' : 'Total charges'}
            </dt>
            <dd className="mt-1 font-mono-nums text-sm font-bold text-slate-900 dark:text-white">
              {formatEuro(totalCharges)}
            </dd>
          </div>
          <div
            className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
              isTvaActive
                ? 'bg-amber-500/10 border-amber-500/30'
                : 'bg-slate-100/80 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-800'
            }`}
          >
            <div>
              <dt
                className={`font-semibold ${
                  creditTvaMois > 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : isTvaActive
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {creditTvaMois > 0 ? 'Crédit de TVA estimé' : 'TVA nette à payer en fin de mois'}
              </dt>
              <p
                className={`text-[11px] ${
                  isTvaActive
                    ? 'text-amber-700/80 dark:text-amber-300/80'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isTvaActive
                  ? `Collectée 10% (${formatEuro(tvaCollectee)}) − Récupérable (${formatEuro(tvaDeductibleMois)})`
                  : 'Option TVA désactivée (franchise en base)'}
              </p>
              {isTvaActive && isMicroStatus && !tvaEligibility.canRecover && (
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                  Micro-entreprise : TVA non récupérable sous le seuil (41 250 €).
                </p>
              )}
            </div>
            <dd
              className={`font-mono-nums text-base font-bold shrink-0 ${
                creditTvaMois > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : isTvaActive
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {creditTvaMois > 0 ? `+ ${formatEuro(creditTvaMois)}` : formatEuro(tvaAReverser)}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );

  const buildExportData = useCallback((): MonthlyExportData => {
    const monthPlat = platCourses.filter((c) => isDateInMonth(c.date_course, selYear, selMonth));
    const monthPriv = privCourses.filter((c) => isDateInMonth(c.date_course, selYear, selMonth));

    const platRides = monthPlat.map((ride) => {
      const ca = Number(ride.ca_brut || 0);
      const km = Number(ride.kilometres || 0);
      const commissionPct = resolvePlatformCommissionPct(
        ride,
        storedPlatCommissions,
        getCommissionForPlatform
      );
      const clientTotal = commissionPct < 100 ? ca / (1 - commissionPct / 100) : ca;
      const conso =
        ride.consommation && ride.consommation > 0 ? ride.consommation : settings.consommation;
      const prix =
        ride.prix_carburant && ride.prix_carburant > 0
          ? ride.prix_carburant
          : settings.prixCarburant;
      const fuelCost = (km * conso * prix) / 100;
      return { ride, commissionPct, clientTotal, fuelCost };
    });

    const privRides = monthPriv.map((ride) => {
      const km = Number(ride.kilometres || 0);
      const conso =
        ride.consommation && ride.consommation > 0 ? ride.consommation : settings.consommation;
      const prix =
        ride.prix_carburant && ride.prix_carburant > 0
          ? ride.prix_carburant
          : settings.prixCarburant;
      const fuelCost = (km * conso * prix) / 100;
      return { ride, fuelCost };
    });

    return {
      summary: {
        monthLabel,
        year: selYear,
        monthIndex: selMonth,
        driverEmail: user?.email || '',
        settings,
        caPlateforme,
        caClientPlateforme,
        commissionPlateforme,
        caPrive,
        caTotal,
        kmMois,
        coutCarburant,
        totalFixes,
        totalPonctuelles,
        tvaPlateforme,
        tvaPrivee,
        tvaAReverser,
        totalCharges,
        margeNette,
        salaireSouhaite,
        resteAvantUrssaf,
        urssafEstimee,
        resteApresUrssaf,
        nbCourses: currMetrics.nbCourses,
        joursTravailles: currMetrics.joursTravailles,
        moyenneJour: currMetrics.moyenneJour,
        weeklyCa,
      },
      platRides,
      privRides,
      fixedCharges: resolvedMonthFixes.map((f) => ({
        active: f.active,
        isInherited: f.isInherited,
      })),
      ponctuelles: monthPonctuelles,
    };
  }, [
    platCourses,
    privCourses,
    selYear,
    selMonth,
    storedPlatCommissions,
    getCommissionForPlatform,
    settings,
    monthLabel,
    user?.email,
    caPlateforme,
    caClientPlateforme,
    commissionPlateforme,
    caPrive,
    caTotal,
    kmMois,
    coutCarburant,
    totalFixes,
    totalPonctuelles,
    tvaPlateforme,
    tvaPrivee,
    tvaAReverser,
    totalCharges,
    margeNette,
    salaireSouhaite,
    resteAvantUrssaf,
    urssafEstimee,
    resteApresUrssaf,
    currMetrics.nbCourses,
    currMetrics.joursTravailles,
    currMetrics.moyenneJour,
    weeklyCa,
    resolvedMonthFixes,
    monthPonctuelles,
  ]);

  const handleExportCsv = () => {
    downloadMonthlyAccountingCsv(buildExportData());
    setExportFeedback(`Export CSV (${monthLabel}) téléchargé pour Excel.`);
    window.setTimeout(() => setExportFeedback(null), 4000);
  };

  const handleExportPdf = () => {
    downloadMonthlyAccountingPdf(buildExportData());
    setExportFeedback(`Récapitulatif PDF (${monthLabel}) téléchargé.`);
    window.setTimeout(() => setExportFeedback(null), 4000);
  };

  const renderExportComptableSection = () => (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 sm:p-6 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-500">
            <Download className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Export comptable mensuel
              </h2>
              <UnlockCountdownBadge feature="finances_export" />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
              {monthLabel} · {currMetrics.nbCourses} course{currMetrics.nbCourses > 1 ? 's' : ''} ·{' '}
              {resolvedMonthFixes.length + monthPonctuelles.length} charge
              {resolvedMonthFixes.length + monthPonctuelles.length > 1 ? 's' : ''}
            </p>
          </div>
        </div>

        {exportUnlocked && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors"
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Export CSV / Excel</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
            >
              <FileText className="h-4 w-4" />
              <span>Récapitulatif PDF</span>
            </button>
          </div>
        )}
      </div>

      {!exportUnlocked ? (
        <FeatureLockCard feature="finances_export" compact />
      ) : exportFeedback ? (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {exportFeedback}
        </div>
      ) : (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Inclut votre CA plateformes &amp; privées, commissions estimées, TVA 10%, carburant, frais fixes reconduits, dépenses ponctuelles et estimation URSSAF.
        </p>
      )}
    </section>
  );

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235203_059bb2a7.png"
        imageAlt="Tableau de bord financier et calcul de rentabilité VTC"
        title="Tableau de bord & Finances"
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>
              Statut {settings.statutFiscal}
              {settings.acre ? ' · ACRE' : ''} · Cotisations {formatNumber(tauxUrssaf, 1)}%
            </span>
            <UnlockCountdownBadge feature="finances_compta" />
          </span>
        }
        actions={
          <div className="inline-grid grid-cols-3 gap-1 rounded-xl border border-white/15 bg-slate-950/75 backdrop-blur-md p-1">
            {[
              { id: 'dashboard', label: 'Tableau' },
              { id: 'synthese', label: 'Synthèse' },
              { id: 'charges', label: 'Frais' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as 'dashboard' | 'synthese' | 'charges')}
                className={`min-h-[38px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  subTab === t.id
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-200 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        }
      />

      {/* Sélecteur de mois */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] px-2.5 sm:px-3 py-2">
        <button
          type="button"
          onClick={() =>
            setSelectedMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
          }
          aria-label="Mois précédent"
          className="inline-flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2.5 text-center">
          <span className="max-w-full truncate font-display text-base sm:text-lg font-bold capitalize text-slate-900 dark:text-white leading-tight">
            {monthLabel}
          </span>
          {!isCurrentMonth && (
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                setSelectedMonth(new Date(d.getFullYear(), d.getMonth(), 1));
              }}
              className="whitespace-nowrap rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 sm:py-1 text-[11px] sm:text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
            >
              Mois actuel
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            setSelectedMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
          }
          aria-label="Mois suivant"
          className="inline-flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {!financesUnlocked ? (
        <div className="space-y-6">
          <FeatureLockCard feature="finances_compta" />
          {subTab === 'charges' && (
            <VehicleMaintenanceCard
              onOpenPage={onNavigate ? () => onNavigate('entretien') : undefined}
            />
          )}
        </div>
      ) : loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : subTab === 'dashboard' ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">CA du mois</p>
              <p className="mt-2 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
                {formatEuro(caTotal)}
              </p>
              <p className="mt-1 font-mono-nums text-xs text-slate-500 dark:text-slate-400">
                {currMetrics.nbCourses} course{currMetrics.nbCourses > 1 ? 's' : ''}
              </p>
            </div>
            <div
              className={`rounded-2xl border p-5 ${
                isTvaActive
                  ? 'border-amber-500/35 bg-amber-500/5 dark:bg-[#111C33]'
                  : 'border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33]'
              }`}
            >
              <p
                className={`text-xs font-medium ${
                  creditTvaMois > 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : isTvaActive
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {creditTvaMois > 0 ? 'Crédit de TVA' : 'TVA nette à payer'}
              </p>
              <p
                className={`mt-2 font-mono-nums text-2xl font-bold ${
                  creditTvaMois > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : isTvaActive
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {creditTvaMois > 0 ? `+ ${formatEuro(creditTvaMois)}` : formatEuro(tvaAReverser)}
              </p>
              <p className="mt-1 font-mono-nums text-[11px] text-slate-500 dark:text-slate-400">
                {isTvaActive
                  ? tvaDeductibleMois > 0
                    ? `Coll. ${formatEuro(tvaCollectee)} − Récup. ${formatEuro(tvaDeductibleMois)}`
                    : `Plat. ${formatEuro(tvaPlateforme)} · Priv. ${formatEuro(tvaPrivee)}`
                  : 'TVA OFF (non applicable)'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Marge nette</p>
              <p className={`mt-2 font-mono-nums text-2xl font-bold ${TIER_STYLES[margeTier].text}`}>
                {formatEuro(margeNette)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {isTvaActive ? 'TVA déduite' : 'Hors TVA (OFF)'}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Km du mois</p>
              <p className="mt-2 font-mono-nums text-2xl font-bold text-cyan-600 dark:text-cyan-400">
                {formatNumber(kmMois, 0)} km
              </p>
              {kmMois > 0 && (
                <p
                  className={`mt-1 font-mono-nums text-xs font-semibold ${
                    TIER_STYLES[getKmTier(caTotal / kmMois, settings)].text
                  }`}
                >
                  {formatNumber(caTotal / kmMois, 2)} €/km
                </p>
              )}
            </div>
            <div className="col-span-2 md:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 flex flex-col justify-between gap-2.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Reste après salaire</p>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                    Marge − salaire
                  </span>
                </div>
                <p
                  className={`mt-1.5 font-mono-nums text-2xl font-bold ${TIER_STYLES[resteAvantUrssafTier].text}`}
                >
                  {formatEuro(resteAvantUrssaf)}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800 pt-2">
                <label
                  htmlFor="salaire-souhaite-input"
                  className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap"
                >
                  Salaire souhaité
                </label>
                <div className="relative w-28 sm:w-32">
                  <input
                    id="salaire-souhaite-input"
                    type="number"
                    inputMode="decimal"
                    step="10"
                    min="0"
                    value={salaireInput}
                    onChange={(e) => handleSalaireChange(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] pl-2.5 pr-6 text-right font-mono-nums text-xs font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                  />
                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono-nums text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    €
                  </span>
                </div>
              </div>
            </div>
            <div className="col-span-2 md:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Reste après URSSAF</p>
                  {settings.statutFiscal !== 'Autre' && (
                    <button
                      type="button"
                      onClick={handleToggleAcre}
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                        settings.acre
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800'
                      }`}
                    >
                      ACRE {settings.acre ? 'ON' : 'OFF'}
                    </button>
                  )}
                </div>
                <p
                  className={`mt-1.5 font-mono-nums text-2xl font-bold ${TIER_STYLES[resteApresUrssafSeulTier].text}`}
                >
                  {formatEuro(resteApresUrssafSeul)}
                </p>
                <p
                  className={`mt-0.5 font-mono-nums text-[11px] ${
                    urssafEstimee > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Marge − URSSAF ({formatNumber(tauxUrssaf, 1)}%) : {formatEuro(urssafEstimee)}
                </p>
              </div>
              <div className="border-t border-slate-200/70 dark:border-slate-800 pt-2.5 flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Après URSSAF et salaire
                  </p>
                  <p className="font-mono-nums text-[10px] text-slate-400 dark:text-slate-500">
                    − {formatEuro(urssafEstimee)} − {formatEuro(salaireSouhaite)}
                  </p>
                </div>
                <p
                  className={`shrink-0 font-mono-nums text-lg font-bold ${TIER_STYLES[resteTier].text}`}
                >
                  {formatEuro(resteApresUrssaf)}
                </p>
              </div>
            </div>
          </div>

          {renderMargeNetteSection()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-cyan-500" />
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                    Chiffre d&apos;affaires par semaine
                  </h2>
                </div>
                <span className="text-xs font-medium capitalize text-slate-500 dark:text-slate-400">
                  {monthLabel}
                </span>
              </div>

              {currMetrics.nbCourses === 0 ? (
                <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                  Aucune course enregistrée sur {monthLabel}.
                </p>
              ) : (
                <div className="mt-5 space-y-3.5">
                  {weeklyCa.map((w, idx) => {
                    const isBest =
                      w.ca_semaine > 0 && Math.abs(w.ca_semaine - currMetrics.meilleureSemaine) < 0.01;
                    return (
                      <div key={`${w.label}-${idx}`} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {w.label}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              ({w.rangeLabel})
                            </span>
                            <span className="hidden sm:inline font-mono-nums text-slate-400 dark:text-slate-500">
                              · {w.nb_courses} c · {formatNumber(w.km_semaine, 0)} km
                            </span>
                          </div>
                          <span
                            className={`font-mono-nums font-semibold shrink-0 ${
                              isBest
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {formatEuro(w.ca_semaine)}
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isBest
                                ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                : 'bg-gradient-to-r from-cyan-500 to-emerald-500/80'
                            }`}
                            style={{
                              width: `${
                                w.ca_semaine > 0
                                  ? Math.max(4, Math.min(100, (w.ca_semaine / maxWeeklyCa) * 100))
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 space-y-5">
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-emerald-500" />
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                      Analyse comparative du mois
                    </h2>
                    <UnlockCountdownBadge feature="finances_comparatif" />
                  </div>
                  {comparatifUnlocked && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono-nums text-xs font-bold ${
                        TIER_STYLES[compCaBrut.tier].softBg
                      } ${TIER_STYLES[compCaBrut.tier].border} ${TIER_STYLES[compCaBrut.tier].text}`}
                    >
                      {compCaBrut.diff > 0.001
                        ? `En avance (+${formatEuro(compCaBrut.diff)})`
                        : compCaBrut.diff < -0.001
                          ? `En retard (${formatEuro(compCaBrut.diff)})`
                          : 'Au même niveau'}
                    </span>
                  )}
                </div>

                {comparatifUnlocked && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium">
                  <span className="text-slate-500 dark:text-slate-400">
                    {isCurrentMonth
                      ? `Comparaison à même date : ${currCompPeriodLabel} vs ${prevCompPeriodLabel}`
                      : `Comparaison mois complet : ${monthLabel} vs ${prevMonthLabel}`}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      {currCompPeriodLabel}
                    </span>
                    <span className="text-slate-400">vs</span>
                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                      <span className="h-2 w-2 rounded-full bg-slate-400 dark:bg-slate-600" />
                      {prevCompPeriodLabel}
                    </span>
                  </div>
                </div>
                )}
              </div>

              {!comparatifUnlocked ? (
                <FeatureLockCard feature="finances_comparatif" compact />
              ) : (
              <>
              {/* 2 Cartes Synthèse Financières en un coup d'œil */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    label: 'CA Brut',
                    curr: currCompMetrics.caTotal,
                    prev: prevMetrics.caTotal,
                    currFormatted: formatEuro(currCompMetrics.caTotal),
                    prevFormatted: formatEuro(prevMetrics.caTotal),
                    comp: compCaBrut,
                    diffFormatted: formatEuro(compCaBrut.diff),
                    valueColor: 'text-slate-900 dark:text-white',
                  },
                  {
                    label: 'Marge nette',
                    curr: currCompMetrics.margeNette,
                    prev: prevMetrics.margeNette,
                    currFormatted: formatEuro(currCompMetrics.margeNette),
                    prevFormatted: formatEuro(prevMetrics.margeNette),
                    comp: compMargeNette,
                    diffFormatted: formatEuro(compMargeNette.diff),
                    valueColor: TIER_STYLES[margeCompTier].text,
                  },
                ].map((hero) => {
                  const maxAbs = Math.max(Math.abs(hero.curr), Math.abs(hero.prev), 1);
                  const currWidth =
                    Math.abs(hero.curr) > 0
                      ? Math.max(6, (Math.abs(hero.curr) / maxAbs) * 100)
                      : 0;
                  const prevWidth =
                    Math.abs(hero.prev) > 0
                      ? Math.max(6, (Math.abs(hero.prev) / maxAbs) * 100)
                      : 0;
                  const currBarClass =
                    hero.curr < 0
                      ? 'bg-red-500'
                      : hero.comp.tier === 'rouge'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500';

                  return (
                    <div
                      key={hero.label}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/55 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {hero.label}
                        </span>
                        {renderDeltaBadge(hero.comp, hero.diffFormatted)}
                      </div>

                      <div className="flex items-baseline justify-between gap-2">
                        <span className={`font-mono-nums text-xl font-extrabold ${hero.valueColor}`}>
                          {hero.currFormatted}
                        </span>
                        <span className="font-mono-nums text-xs text-slate-500 dark:text-slate-400">
                          Préc. : {hero.prevFormatted}
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${currBarClass}`}
                            style={{ width: `${currWidth}%` }}
                          />
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200/60 dark:bg-slate-800/70 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              hero.prev < 0
                                ? 'bg-red-400/70'
                                : 'bg-slate-400 dark:bg-slate-600'
                            }`}
                            style={{ width: `${prevWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Détail des indicateurs avec barres comparatives côte à côte */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {[
                  {
                    label: 'Km parcourus',
                    curr: currCompMetrics.kmMois,
                    prev: prevMetrics.kmMois,
                    currFormatted: `${formatNumber(currCompMetrics.kmMois, 0)} km`,
                    prevFormatted: `${formatNumber(prevMetrics.kmMois, 0)} km`,
                    comp: compKm,
                    diffFormatted: `${formatNumber(compKm.diff, 0)} km`,
                    accentClass: 'text-cyan-600 dark:text-cyan-400',
                    barClass: 'bg-cyan-500',
                  },
                  {
                    label: 'Moyenne par jour',
                    curr: currCompMetrics.moyenneJour,
                    prev: prevMetrics.moyenneJour,
                    currFormatted: `${formatEuro(currCompMetrics.moyenneJour)}/j`,
                    prevFormatted: `${formatEuro(prevMetrics.moyenneJour)}/j`,
                    comp: compMoyJour,
                    diffFormatted: `${formatEuro(compMoyJour.diff)}/j`,
                    accentClass:
                      TIER_STYLES[
                        getGoalTier(
                          settings.objectifSession > 0
                            ? (currCompMetrics.moyenneJour / settings.objectifSession) * 100
                            : 0
                        )
                      ].text,
                    barClass:
                      TIER_STYLES[
                        getGoalTier(
                          settings.objectifSession > 0
                            ? (currCompMetrics.moyenneJour / settings.objectifSession) * 100
                            : 0
                        )
                      ].bg,
                  },
                  {
                    label: 'Jours travaillés',
                    curr: currCompMetrics.joursTravailles,
                    prev: prevMetrics.joursTravailles,
                    currFormatted: `${formatNumber(currCompMetrics.joursTravailles, 0)} j`,
                    prevFormatted: `${formatNumber(prevMetrics.joursTravailles, 0)} j`,
                    comp: compJours,
                    diffFormatted: `${formatNumber(compJours.diff, 0)} j`,
                    accentClass: 'text-slate-900 dark:text-white',
                    barClass: 'bg-emerald-500',
                  },
                  {
                    label: currCompMetrics.dateMeilleureJournee
                      ? `Meilleure journée (${formatDateFr(currCompMetrics.dateMeilleureJournee)})`
                      : 'Meilleure journée',
                    curr: currCompMetrics.meilleureJournee,
                    prev: prevMetrics.meilleureJournee,
                    currFormatted: formatEuro(currCompMetrics.meilleureJournee),
                    prevFormatted: formatEuro(prevMetrics.meilleureJournee),
                    comp: compBestDay,
                    diffFormatted: formatEuro(compBestDay.diff),
                    accentClass: 'text-emerald-600 dark:text-emerald-400',
                    barClass: 'bg-emerald-500',
                  },
                  {
                    label: 'Meilleure semaine',
                    curr: currCompMetrics.meilleureSemaine,
                    prev: prevMetrics.meilleureSemaine,
                    currFormatted: formatEuro(currCompMetrics.meilleureSemaine),
                    prevFormatted: formatEuro(prevMetrics.meilleureSemaine),
                    comp: compBestWeek,
                    diffFormatted: formatEuro(compBestWeek.diff),
                    accentClass: 'text-slate-900 dark:text-white',
                    barClass: 'bg-emerald-500',
                  },
                ].map((row) => {
                  const maxVal = Math.max(Math.abs(row.curr), Math.abs(row.prev), 1);
                  const currW =
                    Math.abs(row.curr) > 0
                      ? Math.max(5, (Math.abs(row.curr) / maxVal) * 100)
                      : 0;
                  const prevW =
                    Math.abs(row.prev) > 0
                      ? Math.max(5, (Math.abs(row.prev) / maxVal) * 100)
                      : 0;

                  return (
                    <div key={row.label} className="py-3 first:pt-1 last:pb-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
                          {row.label}
                        </span>
                        {renderDeltaBadge(row.comp, row.diffFormatted)}
                      </div>

                      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
                        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${row.barClass}`}
                            style={{ width: `${currW}%` }}
                          />
                        </div>
                        <span
                          className={`font-mono-nums text-xs sm:text-sm font-bold text-right min-w-[78px] ${row.accentClass}`}
                        >
                          {row.currFormatted}
                        </span>

                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800/60 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-slate-400 dark:bg-slate-600 transition-all duration-300"
                            style={{ width: `${prevW}%` }}
                          />
                        </div>
                        <span className="font-mono-nums text-[11px] text-slate-400 dark:text-slate-500 text-right min-w-[78px]">
                          {row.prevFormatted}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              </>
              )}
            </section>
          </div>

          <RealCostPerKmCard
            selectedMonth={selectedMonth}
            chargesFixes={chargesFixes}
            depensesPonctuelles={depensesPonctuelles}
          />
          {renderExportComptableSection()}
          <AnnualThresholdsGauge year={selYear} month={selMonth} />
        </div>
      ) : subTab === 'synthese' ? (
        <div className="space-y-6">
          {renderMargeNetteSection()}
          <RealCostPerKmCard
            selectedMonth={selectedMonth}
            chargesFixes={chargesFixes}
            depensesPonctuelles={depensesPonctuelles}
          />
          <AnnualThresholdsGauge year={selYear} month={selMonth} />
          {renderExportComptableSection()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-emerald-500" />
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Répartition du chiffre d&apos;affaires
                </h2>
              </div>

              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">Courses Plateforme (perçu)</dt>
                  <dd className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(caPlateforme)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">
                      Total client plateformes (+ comm.)
                    </dt>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      Base TVA 10% (dont {formatEuro(commissionPlateforme)} comm.)
                    </p>
                  </div>
                  <dd className="font-mono-nums font-semibold text-slate-700 dark:text-slate-200">
                    {formatEuro(caClientPlateforme)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">Courses Privées</dt>
                  <dd className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(caPrive)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">CA Total perçu</dt>
                  <dd className="font-mono-nums font-bold text-slate-900 dark:text-white">
                    {formatEuro(caTotal)}
                  </dd>
                </div>
                <div className="flex justify-between items-center py-2">
                  <div>
                    <dt
                      className={`font-semibold ${
                        creditTvaMois > 0
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : isTvaActive
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {creditTvaMois > 0
                        ? 'Crédit de TVA estimé'
                        : `TVA nette à payer ${isTvaActive ? '(10%)' : '(OFF)'}`}
                    </dt>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500">
                      {isTvaActive
                        ? `Coll. ${formatEuro(tvaCollectee)} − Récup. ${formatEuro(tvaDeductibleMois)}`
                        : 'Option TVA désactivée'}
                    </p>
                  </div>
                  <dd
                    className={`font-mono-nums text-base font-bold ${
                      creditTvaMois > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : isTvaActive
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {creditTvaMois > 0 ? `+ ${formatEuro(creditTvaMois)}` : formatEuro(tvaAReverser)}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-6">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-cyan-500" />
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Structure des charges
                </h2>
              </div>

              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">Carburant cumulé</dt>
                  <dd className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(coutCarburant)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">Frais fixes ({monthLabel})</dt>
                  <dd className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(totalFixes)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt className="text-slate-500 dark:text-slate-400">Dépenses ponctuelles ({monthLabel})</dt>
                  <dd className="font-mono-nums font-semibold text-slate-900 dark:text-white">
                    {formatEuro(totalPonctuelles)}
                  </dd>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                  <dt
                    className={`font-medium ${
                      isTvaActive
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    TVA collectée {isTvaActive ? '(10%)' : '(OFF)'}
                  </dt>
                  <dd
                    className={`font-mono-nums font-semibold ${
                      isTvaActive
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {formatEuro(tvaCollectee)}
                  </dd>
                </div>
                {isTvaActive && (
                  <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                    <dt className="font-medium text-emerald-700 dark:text-emerald-300">
                      TVA récupérable (frais &amp; factures)
                    </dt>
                    <dd className="font-mono-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      − {formatEuro(tvaDeductibleMois)}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between py-2">
                  <dt className="font-semibold text-slate-900 dark:text-white">Marge nette finale</dt>
                  <dd className={`font-mono-nums text-base font-bold ${TIER_STYLES[margeTier].text}`}>
                    {formatEuro(margeNette)}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Frais fixes
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                  {monthLabel} · Reconduits chaque mois · Total : {formatEuro(totalFixes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setChargeLabel('');
                  setChargeAmount('');
                  setChargeHt('');
                  setChargeTvaPct(20);
                  setChargeLastEdited('ttc');
                  setChargeBasis(defaultChargeBasis);
                  setChargeDate(defaultDateForMonth(selYear, selMonth));
                  setModalType('fixe');
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Ajouter un frais fixe</span>
              </button>
            </div>

            {resolvedMonthFixes.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                Aucun frais fixe actif pour {monthLabel} (forfait téléphone, assurance, loyer véhicule, comptable...).
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {resolvedMonthFixes.map((item) => {
                  const c = item.active;
                  return (
                    <li key={c.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {c.nom}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {item.isInherited
                            ? `Reconduit depuis le ${formatDateFr(c.date_charge)}`
                            : item.allVersions.length > 1
                            ? `Mis à jour le ${formatDateFr(c.date_charge)}`
                            : `Actif depuis le ${formatDateFr(c.date_charge)}`}
                        </p>
                        {item.allVersions.length > 1 && (
                          <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                            Historique :{' '}
                            {item.allVersions
                              .map((v) => `${formatEuro(v.montant)} (${formatDateFr(v.date_charge)})`)
                              .join(' → ')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="mr-1 text-right">
                          <span className="font-mono-nums text-sm font-semibold text-slate-900 dark:text-white">
                            {formatEuro(c.montant)}
                          </span>
                          {(() => {
                            const ded = findDeductibleForExpense(settings.tvaDeductibleEntries, c.id);
                            if (!ded || ded.montantTva <= 0) return null;
                            return (
                              <p className="font-mono-nums text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                TVA {formatEuro(ded.montantTva)}
                              </p>
                            );
                          })()}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const ded = findDeductibleForExpense(settings.tvaDeductibleEntries, c.id);
                            setEditingFixe(item);
                            setEditLabel(c.nom);
                            if (ded) {
                              setEditHt(ded.montantHt.toFixed(2));
                              setEditAmount(ded.montantTtc.toFixed(2));
                              setEditTvaPct(ded.tvaPct);
                            } else {
                              setEditHt(Number(c.montant || 0).toFixed(2));
                              setEditAmount(Number(c.montant || 0).toFixed(2));
                              setEditTvaPct(0);
                            }
                            setEditLastEdited('ttc');
                            setEditBasis(defaultChargeBasis);
                            setEditDate(
                              item.isInherited
                                ? defaultDateForMonth(selYear, selMonth)
                                : toIsoDateInput(c.date_charge)
                            );
                          }}
                          aria-label={`Modifier ${c.nom}`}
                          title="Modifier le montant avec date d'effet"
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-500 transition-colors"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingFixe(item)}
                          aria-label={`Supprimer ${c.nom}`}
                          title="Supprimer ce frais fixe"
                          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Dépenses ponctuelles
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                  {monthLabel} · Total : {formatEuro(totalPonctuelles)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setChargeLabel('');
                  setChargeAmount('');
                  setChargeHt('');
                  setChargeTvaPct(20);
                  setChargeLastEdited('ttc');
                  setChargeBasis(defaultChargeBasis);
                  setChargeDate(defaultDateForMonth(selYear, selMonth));
                  setModalType('ponctuelle');
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Ajouter / Scanner</span>
              </button>
            </div>

            {monthPonctuelles.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
                Aucune dépense ponctuelle enregistrée pour {monthLabel} (lavage, péage, pneus...).
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {monthPonctuelles.map((d) => {
                  const ded = findDeductibleForExpense(settings.tvaDeductibleEntries, d.id);
                  return (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {d.libelle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {formatDateFr(d.date_depense)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <span className="font-mono-nums text-sm font-semibold text-slate-900 dark:text-white">
                          {formatEuro(d.montant)}
                        </span>
                        {ded && ded.montantTva > 0 && (
                          <p className="font-mono-nums text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                            TVA {formatEuro(ded.montantTva)}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeletePonctuelle(d.id)}
                        aria-label="Supprimer cette dépense"
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/10 hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </section>

          <VehicleMaintenanceCard
            onOpenPage={onNavigate ? () => onNavigate('entretien') : undefined}
          />
        </div>
      )}

      {modalType && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {modalType === 'fixe' ? 'Ajouter un frais fixe' : 'Ajouter une dépense ponctuelle'}
              </h2>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddCharge} className="mt-4 space-y-4">
              <ReceiptScanStrip
                hint="finances"
                title={
                  modalType === 'fixe'
                    ? 'Scanner une facture (frais fixe)'
                    : 'Scanner péage, parking, garage ou lavage'
                }
                subtitle="Extrait le libellé, la date, le HT, la TVA et le TTC."
                onScanned={(receipt: ScannedExpenseReceipt) => {
                  const combinedLabel =
                    receipt.label && receipt.fournisseur && !receipt.label.toLowerCase().includes(receipt.fournisseur.toLowerCase())
                      ? `${receipt.label} (${receipt.fournisseur})`
                      : receipt.label || receipt.fournisseur || '';
                  if (combinedLabel) setChargeLabel(combinedLabel);
                  if (receipt.date) setChargeDate(receipt.date);
                  const nextTva =
                    typeof receipt.tvaPct === 'number' && receipt.tvaPct >= 0
                      ? receipt.tvaPct
                      : receipt.docType === 'assurance'
                        ? 0
                        : 20;
                  setChargeTvaPct(nextTva);
                  if (typeof receipt.montantHt === 'number' && receipt.montantHt > 0) {
                    setChargeHt(receipt.montantHt.toFixed(2));
                  }
                  if (typeof receipt.montantTtc === 'number' && receipt.montantTtc > 0) {
                    setChargeAmount(receipt.montantTtc.toFixed(2));
                    setChargeLastEdited('ttc');
                  } else if (typeof receipt.montantHt === 'number' && receipt.montantHt > 0) {
                    setChargeAmount(roundEuro2(receipt.montantHt * (1 + nextTva / 100)).toFixed(2));
                    setChargeLastEdited('ht');
                  }
                }}
              />

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Libellé
                </label>
                <input
                  type="text"
                  required
                  value={chargeLabel}
                  onChange={(e) => setChargeLabel(e.target.value)}
                  placeholder={modalType === 'fixe' ? 'Forfait téléphone / Assurance RC Pro' : 'Lavage véhicule'}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    HT / TVA / TTC
                  </span>
                  <div className="inline-flex items-center gap-1">
                    {TVA_RATE_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleChargeTvaPctChange(pct)}
                        className={`rounded-md px-2 py-1 font-mono-nums text-[11px] font-semibold ${
                          chargeTvaPct === pct
                            ? 'bg-cyan-500 text-slate-950'
                            : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {String(pct).replace('.', ',')}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Montant HT (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={chargeHt}
                      onChange={(e) => handleChargeHtChange(e.target.value)}
                      placeholder="100.00"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Montant TTC (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={chargeAmount}
                      onChange={(e) => handleChargeTtcChange(e.target.value)}
                      placeholder="120.00"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono-nums text-slate-600 dark:text-slate-300">
                    TVA :{' '}
                    <strong className={tvaEligibility.canRecover ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                      {formatEuro(Math.max(0, roundEuro2((Number(chargeAmount) || 0) - (Number(chargeHt) || 0))))}
                    </strong>
                    {tvaEligibility.canRecover ? ' (récupérable)' : ' (non récupérable)'}
                  </span>
                  <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden font-bold">
                    {(['HT', 'TTC'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setChargeBasis(b)}
                        className={`px-2 py-0.5 ${
                          chargeBasis === b
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-white dark:bg-slate-900 text-slate-500'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  {modalType === 'fixe' ? "Date d'effet" : 'Date'}
                </label>
                <input
                  type="date"
                  required
                  value={chargeDate}
                  onChange={(e) => setChargeDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              {modalType === 'fixe' && (
                <p className="rounded-xl bg-slate-100 dark:bg-slate-900/70 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
                  Ce frais fixe sera automatiquement reconduit sur tous les mois suivants à compter de sa date d&apos;effet.
                </p>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </form>
          </div>
        </div>
      )}

      {editingFixe && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Modifier ce frais fixe
              </h2>
              <button
                type="button"
                onClick={() => setEditingFixe(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditFixe} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Libellé
                </label>
                <input
                  type="text"
                  required
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    HT / TVA / TTC
                  </span>
                  <div className="inline-flex items-center gap-1">
                    {TVA_RATE_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleEditTvaPctChange(pct)}
                        className={`rounded-md px-2 py-1 font-mono-nums text-[11px] font-semibold ${
                          editTvaPct === pct
                            ? 'bg-cyan-500 text-slate-950'
                            : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {String(pct).replace('.', ',')}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Montant HT (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editHt}
                      onChange={(e) => handleEditHtChange(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Montant TTC (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editAmount}
                      onChange={(e) => handleEditTtcChange(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono-nums text-slate-600 dark:text-slate-300">
                    TVA :{' '}
                    <strong className={tvaEligibility.canRecover ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                      {formatEuro(Math.max(0, roundEuro2((Number(editAmount) || 0) - (Number(editHt) || 0))))}
                    </strong>
                    {tvaEligibility.canRecover ? ' (récupérable)' : ' (non récupérable)'}
                  </span>
                  <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden font-bold">
                    {(['HT', 'TTC'] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setEditBasis(b)}
                        className={`px-2 py-0.5 ${
                          editBasis === b
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-white dark:bg-slate-900 text-slate-500'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Date de mise à jour
                </label>
                <input
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3 py-2.5 text-xs text-cyan-800 dark:text-cyan-200">
                Les mois antérieurs à cette date conserveront l&apos;ancien montant (
                <span className="font-mono-nums font-semibold">
                  {formatEuro(editingFixe.active.montant)}
                </span>
                ). Le nouveau montant s&apos;appliquera à partir du mois de mise à jour choisi.
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {saving ? 'Mise à jour...' : 'Enregistrer la mise à jour'}
              </button>
            </form>
          </div>
        </div>
      )}

      {deletingFixe && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Supprimer &laquo; {deletingFixe.active.nom} &raquo;
              </h2>
              <button
                type="button"
                onClick={() => setDeletingFixe(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {deletingFixe.allVersions.length > 1
                ? 'Ce frais fixe possède plusieurs mises à jour dans votre historique.'
                : 'Confirmez la suppression de ce frais fixe.'}
            </p>

            <div className="space-y-2.5">
              {deletingFixe.allVersions.length > 1 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleDeleteFixeVersion(deletingFixe.active.id)}
                  className="w-full min-h-[44px] rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 disabled:opacity-60"
                >
                  Supprimer uniquement la version du {formatDateFr(deletingFixe.active.date_charge)} (
                  {formatEuro(deletingFixe.active.montant)})
                </button>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => handleDeleteFixeSeries(deletingFixe.allVersions)}
                className="w-full min-h-[44px] rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60"
              >
                {deletingFixe.allVersions.length > 1
                  ? `Supprimer toute la série (${deletingFixe.allVersions.length} versions)`
                  : 'Supprimer définitivement'}
              </button>

              <button
                type="button"
                onClick={() => setDeletingFixe(null)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
