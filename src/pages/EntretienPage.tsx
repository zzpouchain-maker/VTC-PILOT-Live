import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Car,
  Check,
  CheckCircle2,
  FileText,
  Fuel,
  Gauge,
  History,
  Pencil,
  Plus,
  Receipt,
  ShieldAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { FuelTrackerSection } from '../components/FuelTrackerSection';
import { PageHeroBanner } from '../components/PageHeroBanner';
import { ReceiptScanStrip } from '../components/ReceiptScanStrip';
import { FINANCES_UPDATED_EVENT } from '../components/MonthlyGoalProjection';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import {
  computeOdometerInfo,
  evaluateMaintenanceItem,
  formatMaintenanceDateFr,
  generateMaintenanceId,
  getDefaultExpenseTargetForCategory,
  getMaintenanceLevelStyles,
  ItemStatusLevel,
  MAINTENANCE_CATEGORY_LABELS,
  normalizeMaintenanceState,
  RideKmRow,
  roundEuro,
  syncOdometerWithReading,
} from '../lib/maintenance';
import {
  generateTvaEntryId,
  isMicroFiscalStatus,
  roundEuro2,
} from '../lib/tvaDeductible';
import { ScannedExpenseReceipt } from '../lib/expenseOcr';
import { supabase } from '../lib/supabase';
import {
  AppTab,
  DeductibleTvaEntry,
  MaintenanceCategory,
  MaintenanceExpenseBasis,
  MaintenanceExpenseTarget,
  MaintenanceInvoiceRecord,
  MaintenanceItem,
  VehicleMaintenanceState,
} from '../types/vtc';

interface EntretienPageProps {
  onNavigate?: (tab: AppTab) => void;
}

const TVA_OPTIONS = [0, 5.5, 10, 20];

type SubTab = 'rappels' | 'carburant' | 'historique';
type HistoryFilter = 'all' | 'reparations' | 'entretien' | 'admin';

function buildExpenseLabel(
  category: MaintenanceCategory,
  label: string,
  garage?: string
): string {
  const prefix =
    category === 'reparation'
      ? 'Réparation'
      : category === 'assurance'
        ? 'Assurance'
        : category === 'controle_technique'
          ? 'Contrôle technique'
          : category === 'nettoyage'
            ? 'Nettoyage'
            : 'Entretien';
  const base = label.toLowerCase().includes(prefix.toLowerCase()) ? label : `${prefix} — ${label}`;
  return garage?.trim() ? `${base} (${garage.trim()})` : base;
}

function toIsoNoon(dateYmd: string): string {
  const parsed = new Date(`${dateYmd || todayIsoDate()}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

export const EntretienPage: React.FC<EntretienPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const { settings, updateSettings } = useDriverSettings();

  const [subTab, setSubTab] = useState<SubTab>('rappels');
  const [fuelScanSignal, setFuelScanSignal] = useState(0);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [rideRows, setRideRows] = useState<RideKmRow[]>([]);
  const [loadingKm, setLoadingKm] = useState(false);

  // Feedback & errors
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Odometer editor
  const [editingOdo, setEditingOdo] = useState(false);
  const [odoInput, setOdoInput] = useState('');

  // Reminder item form
  const [itemFormOpen, setItemFormOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemLabel, setItemLabel] = useState('');
  const [itemCategory, setItemCategory] = useState<MaintenanceCategory>('revision');
  const [itemIntervalKm, setItemIntervalKm] = useState('');
  const [itemIntervalMonths, setItemIntervalMonths] = useState('');
  const [itemLastDoneKm, setItemLastDoneKm] = useState('');
  const [itemLastDoneDate, setItemLastDoneDate] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);

  // Invoice / Repair modal
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [savingInvoice, setSavingInvoice] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<MaintenanceInvoiceRecord | null>(null);
  const [invItemId, setInvItemId] = useState<string>('');
  const [invCategory, setInvCategory] = useState<MaintenanceCategory>('reparation');
  const [invLabel, setInvLabel] = useState('');
  const [invDate, setInvDate] = useState(todayIsoDate());
  const [invKm, setInvKm] = useState('');
  const [invHt, setInvHt] = useState('');
  const [invTvaPct, setInvTvaPct] = useState<number>(20);
  const [invTtc, setInvTtc] = useState('');
  const [invLastEdited, setInvLastEdited] = useState<'ht' | 'ttc'>('ttc');
  const [invGarage, setInvGarage] = useState('');
  const [invNumero, setInvNumero] = useState('');
  const [invNotes, setInvNotes] = useState('');
  const [invTarget, setInvTarget] = useState<MaintenanceExpenseTarget>('ponctuelle');
  const [invBasis, setInvBasis] = useState<MaintenanceExpenseBasis>('TTC');

  // Inline delete confirm for invoice
  const [confirmDeleteInvoiceId, setConfirmDeleteInvoiceId] = useState<string | null>(null);
  const [alsoDeleteFinanceRow, setAlsoDeleteFinanceRow] = useState(true);
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(null);

  const isMicro =
    settings.statutFiscal === 'Auto Entrepreneur' ||
    settings.statutFiscal === 'Micro-entreprise';
  const defaultBasis: MaintenanceExpenseBasis =
    !isMicro && settings.tvaApplicable ? 'HT' : 'TTC';

  const savedState: VehicleMaintenanceState = useMemo(
    () => normalizeMaintenanceState(settings.entretienVehicule),
    [settings.entretienVehicule]
  );
  const historique = savedState.historique ?? [];
  const fuelCount = settings.pleinsCarburant?.length ?? 0;

  const notify = useCallback((msg: string) => {
    setErrorMsg(null);
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const persistState = useCallback(
    (next: VehicleMaintenanceState) => {
      updateSettings({ entretienVehicule: next });
    },
    [updateSettings]
  );

  const loadRidesKm = useCallback(async () => {
    if (!user) return;
    setLoadingKm(true);
    try {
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
    } finally {
      setLoadingKm(false);
    }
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

  const evaluated = useMemo(() => {
    const order: Record<ItemStatusLevel, number> = { crit: 0, warn: 1, ok: 2, unset: 3 };
    return savedState.items
      .map((item) =>
        evaluateMaintenanceItem(item, odometerInfo.estimatedOdometer, odometerInfo.hasOdometer)
      )
      .sort((a, b) => order[a.level] - order[b.level]);
  }, [savedState.items, odometerInfo.estimatedOdometer, odometerInfo.hasOdometer]);

  const reminderCounts = useMemo(() => {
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

  const invoiceStats = useMemo(() => {
    const currentYear = new Date().getFullYear();
    let totalHt = 0;
    let totalTtc = 0;
    let yearTtc = 0;
    let totalReparationsTtc = 0;

    for (const inv of historique) {
      const ht = Number(inv.montantHt || 0);
      const ttc = Number(inv.montantTtc || 0);
      totalHt += ht;
      totalTtc += ttc;
      if (inv.date?.startsWith(String(currentYear))) yearTtc += ttc;
      if (inv.category === 'reparation') totalReparationsTtc += ttc;
    }

    const totalTva = Math.max(0, totalTtc - totalHt);
    const coutParKm =
      odometerInfo.totalAppKm > 0 ? totalTtc / odometerInfo.totalAppKm : null;

    return {
      totalHt,
      totalTtc,
      totalTva,
      yearTtc,
      totalReparationsTtc,
      count: historique.length,
      currentYear,
      coutParKm,
    };
  }, [historique, odometerInfo.totalAppKm]);

  const filteredHistory = useMemo(() => {
    const sorted = [...historique].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    if (historyFilter === 'reparations') {
      return sorted.filter((h) => h.category === 'reparation');
    }
    if (historyFilter === 'entretien') {
      return sorted.filter((h) =>
        ['revision', 'pneus', 'freins', 'nettoyage', 'autre'].includes(h.category)
      );
    }
    if (historyFilter === 'admin') {
      return sorted.filter((h) =>
        ['controle_technique', 'assurance', 'carte_pro'].includes(h.category)
      );
    }
    return sorted;
  }, [historique, historyFilter]);

  // --- Odometer handlers ---
  const handleOpenOdoEdit = () => {
    setOdoInput(
      odometerInfo.estimatedOdometer > 0 ? String(Math.round(odometerInfo.estimatedOdometer)) : ''
    );
    setEditingOdo(true);
  };

  const handleSaveOdometer = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(0, Math.round(Number(odoInput)));
    if (!Number.isFinite(parsed)) return;
    persistState({
      ...savedState,
      odometreKm: parsed,
      odometreUpdatedAtIso: new Date().toISOString(),
    });
    setEditingOdo(false);
    notify(`Compteur mis à jour à ${formatNumber(parsed, 0)} km.`);
  };

  // --- HT / TVA / TTC live math ---
  const handleHtChange = (val: string) => {
    setInvHt(val);
    setInvLastEdited('ht');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setInvTtc('');
      return;
    }
    setInvTtc(String(roundEuro(num * (1 + invTvaPct / 100)).toFixed(2)));
  };

  const handleTtcChange = (val: string) => {
    setInvTtc(val);
    setInvLastEdited('ttc');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setInvHt('');
      return;
    }
    setInvHt(String(roundEuro(num / (1 + invTvaPct / 100)).toFixed(2)));
  };

  const handleTvaChange = (nextPct: number) => {
    setInvTvaPct(nextPct);
    if (invLastEdited === 'ht') {
      const num = Number(invHt);
      if (invHt.trim() && Number.isFinite(num) && num >= 0) {
        setInvTtc(String(roundEuro(num * (1 + nextPct / 100)).toFixed(2)));
      }
    } else {
      const num = Number(invTtc);
      if (invTtc.trim() && Number.isFinite(num) && num >= 0) {
        setInvHt(String(roundEuro(num / (1 + nextPct / 100)).toFixed(2)));
      }
    }
  };

  const parsedHt = Number(invHt) || 0;
  const parsedTtc = Number(invTtc) || 0;
  const computedTvaEuro = Math.max(0, roundEuro(parsedTtc - parsedHt));
  const syncedPreviewAmount = invBasis === 'HT' ? parsedHt : parsedTtc;

  // --- Open invoice modal ---
  const openNewInvoiceModal = (opts?: { item?: MaintenanceItem; category?: MaintenanceCategory }) => {
    setEditingInvoice(null);
    setErrorMsg(null);
    const linked = opts?.item ?? null;
    const cat = linked?.category ?? opts?.category ?? 'reparation';
    setInvItemId(linked?.id ?? '');
    setInvCategory(cat);
    setInvLabel(linked ? linked.label : '');
    setInvDate(todayIsoDate());
    setInvKm(odometerInfo.hasOdometer ? String(Math.round(odometerInfo.estimatedOdometer)) : '');
    setInvHt('');
    setInvTvaPct(cat === 'assurance' ? 0 : 20);
    setInvTtc('');
    setInvLastEdited('ttc');
    setInvGarage('');
    setInvNumero('');
    setInvNotes('');
    setInvTarget(getDefaultExpenseTargetForCategory(cat));
    setInvBasis(defaultBasis);
    setInvoiceModalOpen(true);
  };

  const openEditInvoiceModal = (record: MaintenanceInvoiceRecord) => {
    setEditingInvoice(record);
    setErrorMsg(null);
    setInvItemId(record.itemId ?? '');
    setInvCategory(record.category);
    setInvLabel(record.label);
    setInvDate(record.date || todayIsoDate());
    setInvKm(typeof record.km === 'number' ? String(record.km) : '');
    setInvHt(record.montantHt > 0 ? record.montantHt.toFixed(2) : '');
    setInvTvaPct(typeof record.tvaPct === 'number' ? record.tvaPct : 20);
    setInvTtc(record.montantTtc > 0 ? record.montantTtc.toFixed(2) : '');
    setInvLastEdited('ttc');
    setInvGarage(record.garage ?? '');
    setInvNumero(record.numeroFacture ?? '');
    setInvNotes(record.notes ?? '');
    setInvTarget(record.targetExpenseType);
    setInvBasis(record.expenseBasis ?? defaultBasis);
    setInvoiceModalOpen(true);
  };

  const handleInvoiceCategoryChange = (nextCat: MaintenanceCategory) => {
    setInvCategory(nextCat);
    if (!editingInvoice) {
      setInvTarget(getDefaultExpenseTargetForCategory(nextCat));
      if (nextCat === 'assurance') {
        handleTvaChange(0);
      }
    }
  };

  const handleInvoiceItemLinkChange = (nextItemId: string) => {
    setInvItemId(nextItemId);
    const found = savedState.items.find((it) => it.id === nextItemId);
    if (found) {
      setInvCategory(found.category);
      if (!invLabel.trim() || savedState.items.some((it) => it.label === invLabel)) {
        setInvLabel(found.label);
      }
      if (!editingInvoice) {
        setInvTarget(getDefaultExpenseTargetForCategory(found.category));
        if (found.category === 'assurance') handleTvaChange(0);
      }
    }
  };

  // --- Save invoice + sync with Supabase charges_fixes / depense_ponctuelle ---
  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const trimmedLabel = invLabel.trim();
    if (!trimmedLabel) return;
    if (parsedTtc <= 0 && parsedHt <= 0) {
      setErrorMsg('Saisissez un montant HT ou TTC supérieur à 0 €.');
      return;
    }

    setSavingInvoice(true);
    setErrorMsg(null);

    try {
      const amountHt = roundEuro(parsedHt);
      const amountTtc = roundEuro(parsedTtc);
      const amountForFinance = roundEuro(invBasis === 'HT' ? amountHt : amountTtc);
      const financeLabel = buildExpenseLabel(invCategory, trimmedLabel, invGarage);
      const isoDate = toIsoNoon(invDate);

      let nextLinkedExpenseId: string | null = editingInvoice?.linkedExpenseId ?? null;
      const prevTarget = editingInvoice?.targetExpenseType ?? 'aucune';
      const prevLinkedId = editingInvoice?.linkedExpenseId ?? null;

      // Clean up old Supabase row if target changed or disabled
      if (prevLinkedId && prevTarget !== 'aucune' && prevTarget !== invTarget) {
        const oldTable = prevTarget === 'fixe' ? 'charges_fixes' : 'depense_ponctuelle';
        const { error: delErr } = await supabase
          .from(oldTable)
          .delete()
          .eq('id', prevLinkedId)
          .eq('user_id', user.id);
        if (delErr) {
          throw new Error(`Impossible de déplacer l'ancienne écriture Finances : ${delErr.message}`);
        }
        nextLinkedExpenseId = null;
      }

      if (invTarget === 'aucune') {
        nextLinkedExpenseId = null;
      } else if (invTarget === 'fixe') {
        if (nextLinkedExpenseId && prevTarget === 'fixe') {
          const { error: updErr } = await supabase
            .from('charges_fixes')
            .update({
              nom: financeLabel,
              montant: amountForFinance,
              date_charge: isoDate,
            })
            .eq('id', nextLinkedExpenseId)
            .eq('user_id', user.id);
          if (updErr) {
            throw new Error(`Mise à jour frais fixe échouée : ${updErr.message}`);
          }
        } else {
          const { data: insData, error: insErr } = await supabase
            .from('charges_fixes')
            .insert({
              user_id: user.id,
              nom: financeLabel,
              montant: amountForFinance,
              date_charge: isoDate,
            })
            .select('id')
            .single();
          if (insErr) {
            throw new Error(`Ajout dans les frais fixes échoué : ${insErr.message}`);
          }
          nextLinkedExpenseId = insData?.id ? String(insData.id) : null;
        }
      } else {
        if (nextLinkedExpenseId && prevTarget === 'ponctuelle') {
          const { error: updErr } = await supabase
            .from('depense_ponctuelle')
            .update({
              libelle: financeLabel,
              montant: amountForFinance,
              date_depense: isoDate,
            })
            .eq('id', nextLinkedExpenseId)
            .eq('user_id', user.id);
          if (updErr) {
            throw new Error(`Mise à jour dépense ponctuelle échouée : ${updErr.message}`);
          }
        } else {
          const { data: insData, error: insErr } = await supabase
            .from('depense_ponctuelle')
            .insert({
              user_id: user.id,
              libelle: financeLabel,
              montant: amountForFinance,
              date_depense: isoDate,
            })
            .select('id')
            .single();
          if (insErr) {
            throw new Error(`Ajout dans les dépenses ponctuelles échoué : ${insErr.message}`);
          }
          nextLinkedExpenseId = insData?.id ? String(insData.id) : null;
        }
      }

      const kmVal = invKm.trim() ? Math.max(0, Math.round(Number(invKm))) : null;
      const newRecord: MaintenanceInvoiceRecord = {
        id: editingInvoice?.id ?? generateMaintenanceId('fact'),
        itemId: invItemId || null,
        category: invCategory,
        label: trimmedLabel,
        date: invDate || todayIsoDate(),
        km: kmVal !== null && Number.isFinite(kmVal) ? kmVal : null,
        montantHt: amountHt,
        tvaPct: invTvaPct,
        montantTtc: amountTtc,
        garage: invGarage.trim() || undefined,
        numeroFacture: invNumero.trim() || undefined,
        notes: invNotes.trim() || undefined,
        targetExpenseType: invTarget,
        expenseBasis: invBasis,
        syncedAmount: invTarget === 'aucune' ? null : amountForFinance,
        linkedExpenseId: nextLinkedExpenseId,
        createdAt: editingInvoice?.createdAt ?? new Date().toISOString(),
      };

      const nextHistorique = editingInvoice
        ? historique.map((h) => (h.id === editingInvoice.id ? newRecord : h))
        : [newRecord, ...historique];

      // Auto-update linked reminder's lastDoneKm & lastDoneDate
      const nextItems = invItemId
        ? savedState.items.map((it) => {
            if (it.id !== invItemId) return it;
            const shouldUpdateDate = !it.lastDoneDate || newRecord.date >= it.lastDoneDate;
            const shouldUpdateKm =
              kmVal !== null &&
              (typeof it.lastDoneKm !== 'number' || kmVal >= it.lastDoneKm);
            return {
              ...it,
              lastDoneDate: shouldUpdateDate ? newRecord.date : it.lastDoneDate,
              lastDoneKm: shouldUpdateKm ? kmVal : it.lastDoneKm,
            };
          })
        : savedState.items;

      const tvaMontant = roundEuro2(Math.max(0, amountTtc - amountHt));
      const existingTvaEntries = settings.tvaDeductibleEntries ?? [];
      const filteredTvaEntries = existingTvaEntries.filter(
        (entry) => entry.linkedMaintenanceId !== newRecord.id
      );
      const nextTvaEntries: DeductibleTvaEntry[] =
        tvaMontant > 0
          ? [
              {
                id: generateTvaEntryId(),
                sourceType:
                  invTarget === 'fixe'
                    ? 'fixe'
                    : invTarget === 'ponctuelle'
                      ? 'ponctuelle'
                      : 'entretien',
                linkedExpenseId: nextLinkedExpenseId,
                linkedMaintenanceId: newRecord.id,
                label: financeLabel,
                date: newRecord.date,
                montantHt: amountHt,
                tvaPct: invTvaPct,
                montantTva: tvaMontant,
                montantTtc: amountTtc,
              },
              ...filteredTvaEntries,
            ]
          : filteredTvaEntries;

      const isCorrectingActiveOdo = Boolean(
        editingInvoice &&
          typeof editingInvoice.km === 'number' &&
          editingInvoice.km === savedState.odometreKm
      );
      const odoSync = syncOdometerWithReading(
        {
          ...savedState,
          items: nextItems,
          historique: nextHistorique,
        },
        kmVal,
        odometerInfo.estimatedOdometer,
        newRecord.date,
        isCorrectingActiveOdo
      );

      updateSettings({
        entretienVehicule: odoSync.state,
        tvaDeductibleEntries: nextTvaEntries,
      });

      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
      setInvoiceModalOpen(false);
      setEditingInvoice(null);
      setSubTab('historique');

      const destText =
        invTarget === 'fixe'
          ? ` et remontée dans vos Frais fixes (${formatEuro(amountForFinance)} ${invBasis})`
          : invTarget === 'ponctuelle'
            ? ` et remontée dans vos Dépenses ponctuelles (${formatEuro(amountForFinance)} ${invBasis})`
            : '';
      const odoText =
        odoSync.updated && kmVal !== null
          ? ` · Compteur mis à jour : ${formatNumber(kmVal, 0)} km`
          : '';
      notify(`Facture « ${trimmedLabel} » enregistrée${destText}${odoText}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSavingInvoice(false);
    }
  };

  // --- Delete invoice (+ optional linked Finance row) ---
  const handleConfirmDeleteInvoice = async (record: MaintenanceInvoiceRecord) => {
    if (!user) return;
    setDeletingInvoiceId(record.id);
    setErrorMsg(null);
    try {
      if (alsoDeleteFinanceRow && record.linkedExpenseId && record.targetExpenseType !== 'aucune') {
        const table = record.targetExpenseType === 'fixe' ? 'charges_fixes' : 'depense_ponctuelle';
        const { error: delErr } = await supabase
          .from(table)
          .delete()
          .eq('id', record.linkedExpenseId)
          .eq('user_id', user.id);
        if (delErr) {
          throw new Error(`Suppression dans Finances impossible : ${delErr.message}`);
        }
        window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
      }

      const nextTvaEntries = (settings.tvaDeductibleEntries ?? []).filter(
        (entry) =>
          entry.linkedMaintenanceId !== record.id &&
          !(record.linkedExpenseId && entry.linkedExpenseId === record.linkedExpenseId)
      );

      updateSettings({
        entretienVehicule: {
          ...savedState,
          historique: historique.filter((h) => h.id !== record.id),
        },
        tvaDeductibleEntries: nextTvaEntries,
      });
      setConfirmDeleteInvoiceId(null);
      notify(`Facture « ${record.label} » supprimée.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setDeletingInvoiceId(null);
    }
  };

  // --- Reminder item handlers ---
  const handleMarkDoneToday = (item: MaintenanceItem) => {
    const today = todayIsoDate();
    const nextKm =
      item.intervalKm && odometerInfo.hasOdometer
        ? Math.round(odometerInfo.estimatedOdometer)
        : item.lastDoneKm ?? null;
    persistState({
      ...savedState,
      items: savedState.items.map((it) =>
        it.id === item.id
          ? {
              ...it,
              lastDoneKm: item.intervalKm ? nextKm : it.lastDoneKm,
              lastDoneDate: item.intervalMonths ? today : it.lastDoneDate ?? today,
            }
          : it
      ),
    });
    notify(`« ${item.label} » marqué comme effectué (sans facture).`);
  };

  const handleOpenAddItem = () => {
    setEditingItemId(null);
    setItemLabel('');
    setItemCategory('autre');
    setItemIntervalKm('');
    setItemIntervalMonths('12');
    setItemLastDoneKm(
      odometerInfo.hasOdometer ? String(Math.round(odometerInfo.estimatedOdometer)) : ''
    );
    setItemLastDoneDate(todayIsoDate());
    setItemNotes('');
    setItemFormOpen(true);
  };

  const handleOpenEditItem = (item: MaintenanceItem) => {
    setEditingItemId(item.id);
    setItemLabel(item.label);
    setItemCategory(item.category);
    setItemIntervalKm(item.intervalKm ? String(item.intervalKm) : '');
    setItemIntervalMonths(item.intervalMonths ? String(item.intervalMonths) : '');
    setItemLastDoneKm(typeof item.lastDoneKm === 'number' ? String(item.lastDoneKm) : '');
    setItemLastDoneDate(item.lastDoneDate || '');
    setItemNotes(item.notes || '');
    setItemFormOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemLabel.trim();
    if (!trimmed) return;
    const nextItem: MaintenanceItem = {
      id: editingItemId ?? generateMaintenanceId('maint'),
      label: trimmed,
      category: itemCategory,
      intervalKm: itemIntervalKm.trim() ? Math.max(100, Math.round(Number(itemIntervalKm))) : null,
      lastDoneKm: itemLastDoneKm.trim() ? Math.max(0, Math.round(Number(itemLastDoneKm))) : null,
      intervalMonths: itemIntervalMonths.trim()
        ? Math.max(1, Math.round(Number(itemIntervalMonths)))
        : null,
      lastDoneDate: itemLastDoneDate.trim() || null,
      notes: itemNotes.trim() || undefined,
    };
    const nextItems = editingItemId
      ? savedState.items.map((it) => (it.id === editingItemId ? nextItem : it))
      : [...savedState.items, nextItem];
    persistState({ ...savedState, items: nextItems });
    setItemFormOpen(false);
    setEditingItemId(null);
    notify(editingItemId ? `Rappel « ${trimmed} » mis à jour.` : `Rappel « ${trimmed} » ajouté.`);
  };

  const handleDeleteItem = (id: string) => {
    const target = savedState.items.find((it) => it.id === id);
    persistState({ ...savedState, items: savedState.items.filter((it) => it.id !== id) });
    setConfirmDeleteItemId(null);
    if (target) notify(`Rappel « ${target.label} » supprimé.`);
  };

  return (
    <div className="space-y-6">
      <PageHeroBanner
        imageSrc="/assets/aistudio/Capture_d__cran_2026-11-27_235143_8e292539.png"
        imageAlt="Entretien véhicule VTC"
        title="Entretien & Factures"
        subtitle="Rappels kilométriques, réparations diverses et remontée auto dans vos Finances (100 % gratuit)"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSubTab('carburant');
                setFuelScanSignal((s) => s + 1);
              }}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-cyan-500 px-3.5 text-xs font-bold text-slate-950 shadow-sm hover:bg-cyan-400 transition-colors whitespace-nowrap"
            >
              <Camera className="h-4 w-4" />
              Scanner carburant
            </button>
            <button
              type="button"
              onClick={() => openNewInvoiceModal({ category: 'reparation' })}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-slate-950 shadow-sm hover:bg-amber-400 transition-colors whitespace-nowrap"
            >
              <Wrench className="h-4 w-4" />
              Réparation diverse
            </button>
            <button
              type="button"
              onClick={() => openNewInvoiceModal({ category: 'revision' })}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-500 px-3.5 text-xs font-bold text-slate-950 shadow-sm hover:bg-emerald-400 transition-colors whitespace-nowrap"
            >
              <Camera className="h-4 w-4" />
              Facture / OCR
            </button>
          </div>
        }
      />

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && !invoiceModalOpen && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Compteur kilométrique */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5">
        {!editingOdo ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                <Gauge className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Compteur véhicule estimé
                </p>
                <p className="font-mono-nums text-2xl font-extrabold text-slate-900 dark:text-white leading-tight">
                  {odometerInfo.hasOdometer
                    ? `${formatNumber(odometerInfo.estimatedOdometer, 0)} km`
                    : 'Non renseigné'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {loadingKm
                    ? 'Synchronisation des km enregistrés...'
                    : odometerInfo.updatedAt
                      ? `Base ${formatNumber(savedState.odometreKm, 0)} km + ${formatNumber(
                          odometerInfo.kmSinceUpdate,
                          0
                        )} km enregistrés depuis le ${formatMaintenanceDateFr(odometerInfo.updatedAt)}`
                      : odometerInfo.totalAppKm > 0
                        ? `${formatNumber(odometerInfo.totalAppKm, 0)} km enregistrés dans l'appli — saisissez votre vrai compteur`
                        : 'Saisissez le kilométrage actuel de votre tableau de bord'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenOdoEdit}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-4 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition-colors"
            >
              <Car className="h-4 w-4" />
              {savedState.odometreKm > 0 ? 'Mettre à jour le compteur' : 'Saisir le compteur'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSaveOdometer} className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[200px]">
              <label
                htmlFor="entretien-odo-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Kilométrage actuel au tableau de bord (km)
              </label>
              <input
                id="entretien-odo-input"
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                required
                value={odoInput}
                onChange={(e) => setOdoInput(e.target.value)}
                placeholder="Ex : 124500"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3.5 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditingOdo(false)}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                Enregistrer
              </button>
            </div>
          </form>
        )}
      </section>

      {/* KPI dépenses véhicule */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total frais véhicule (TTC)</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatEuro(invoiceStats.totalTtc)}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            HT {formatEuro(invoiceStats.totalHt)} · TVA {formatEuro(invoiceStats.totalTva)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Dépenses {invoiceStats.currentYear} (TTC)
          </p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-amber-600 dark:text-amber-400">
            {formatEuro(invoiceStats.yearTtc)}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            {invoiceStats.count} facture{invoiceStats.count > 1 ? 's' : ''} saisie
            {invoiceStats.count > 1 ? 's' : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Réparations diverses</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-red-600 dark:text-red-400">
            {formatEuro(invoiceStats.totalReparationsTtc)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Imprévus &amp; pannes
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Alertes actives</p>
          <p
            className={`mt-1.5 font-mono-nums text-2xl font-bold ${
              reminderCounts.crit > 0
                ? 'text-red-600 dark:text-red-400'
                : reminderCounts.warn > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {reminderCounts.crit + reminderCounts.warn}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {reminderCounts.crit} dépassé{reminderCounts.crit > 1 ? 's' : ''} · {reminderCounts.warn}{' '}
            bientôt
          </p>
        </div>
      </section>

      {/* Navigation interne */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-1 gap-1">
          <button
            type="button"
            onClick={() => setSubTab('rappels')}
            className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              subTab === 'rappels'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ShieldAlert className="h-4 w-4" />
            Rappels ({evaluated.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('carburant')}
            className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              subTab === 'carburant'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Fuel className="h-4 w-4" />
            Carburant &amp; conso ({fuelCount})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('historique')}
            className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              subTab === 'historique'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="h-4 w-4" />
            Factures ({historique.length})
          </button>
        </div>

        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('finances')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111C33] px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Receipt className="h-3.5 w-3.5 text-emerald-500" />
            Voir mes Finances
          </button>
        )}
      </div>

      {/* ONGLET 1 : RAPPELS & ÉCHÉANCES */}
      {subTab === 'rappels' ? (
        <section className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {evaluated.map((ev) => {
              const style = getMaintenanceLevelStyles(ev.level);
              const isConfirmingDel = confirmDeleteItemId === ev.item.id;
              return (
                <div
                  key={ev.item.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5 flex flex-col justify-between gap-3.5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                          {ev.item.label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {MAINTENANCE_CATEGORY_LABELS[ev.item.category]}
                          {ev.item.intervalKm
                            ? ` · Tous les ${formatNumber(ev.item.intervalKm, 0)} km`
                            : ''}
                          {ev.item.intervalMonths ? ` · Tous les ${ev.item.intervalMonths} mois` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold ${style.badge}`}
                      >
                        {ev.statusLabel}
                      </span>
                    </div>

                    {ev.level !== 'unset' ? (
                      <>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
                            style={{ width: `${ev.progressPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-mono-nums">
                          {ev.remainingKm !== null && ev.nextKm !== null && (
                            <span className={style.text}>
                              {ev.remainingKm <= 0
                                ? `Dépassé de ${formatNumber(Math.abs(ev.remainingKm), 0)} km`
                                : `Reste ${formatNumber(ev.remainingKm, 0)} km`}{' '}
                              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                ({formatNumber(ev.nextKm, 0)} km)
                              </span>
                            </span>
                          )}
                          {ev.remainingDays !== null && ev.nextDate && (
                            <span className={style.text}>
                              {ev.remainingDays <= 0
                                ? `Échu le ${formatMaintenanceDateFr(ev.nextDate)}`
                                : `${formatMaintenanceDateFr(ev.nextDate)} (${ev.remainingDays} j)`}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Saisissez une facture ou configurez la dernière date / km pour activer le
                        suivi automatique.
                      </p>
                    )}

                    {ev.item.notes && (
                      <p className="text-[11px] italic text-slate-500 dark:text-slate-400">
                        {ev.item.notes}
                      </p>
                    )}
                  </div>

                  {!isConfirmingDel ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 dark:border-slate-800 pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openNewInvoiceModal({ item: ev.item })}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/35 px-2.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Saisir facture
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMarkDoneToday(ev.item)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Fait
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditItem(ev.item)}
                          aria-label={`Modifier ${ev.item.label}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteItemId(ev.item.id)}
                          aria-label={`Supprimer ${ev.item.label}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-red-500/15 hover:text-red-500 dark:text-slate-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 border-t border-red-500/25 pt-3 text-xs">
                      <span className="font-semibold text-red-600 dark:text-red-400">
                        Supprimer ce rappel ?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteItemId(null)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                        >
                          Annuler
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteItem(ev.item.id)}
                          className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-500"
                        >
                          Supprimer
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!itemFormOpen ? (
            <button
              type="button"
              onClick={handleOpenAddItem}
              className="inline-flex min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Ajouter un rappel d&apos;entretien
            </button>
          ) : (
            <form
              onSubmit={handleSaveItem}
              className="rounded-2xl border border-cyan-500/35 bg-white dark:bg-[#111C33] p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {editingItemId ? 'Modifier le rappel' : 'Nouveau rappel d’entretien'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setItemFormOpen(false);
                    setEditingItemId(null);
                  }}
                  aria-label="Fermer"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Intitulé
                  </label>
                  <input
                    type="text"
                    required
                    value={itemLabel}
                    onChange={(e) => setItemLabel(e.target.value)}
                    placeholder="Ex : Courroie de distribution"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Catégorie
                  </label>
                  <select
                    value={itemCategory}
                    onChange={(e) => setItemCategory(e.target.value as MaintenanceCategory)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {(Object.keys(MAINTENANCE_CATEGORY_LABELS) as MaintenanceCategory[]).map(
                      (cat) => (
                        <option key={cat} value={cat}>
                          {MAINTENANCE_CATEGORY_LABELS[cat]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Intervalle (km)
                  </label>
                  <input
                    type="number"
                    min="100"
                    step="100"
                    value={itemIntervalKm}
                    onChange={(e) => setItemIntervalKm(e.target.value)}
                    placeholder="15000"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Dernier fait à (km)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={itemLastDoneKm}
                    onChange={(e) => setItemLastDoneKm(e.target.value)}
                    placeholder="120000"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Intervalle (mois)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="120"
                    step="1"
                    value={itemIntervalMonths}
                    onChange={(e) => setItemIntervalMonths(e.target.value)}
                    placeholder="12"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Dernière date
                  </label>
                  <input
                    type="date"
                    value={itemLastDoneDate}
                    onChange={(e) => setItemLastDoneDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Note (garage, référence pièces...)
                </label>
                <input
                  type="text"
                  value={itemNotes}
                  onChange={(e) => setItemNotes(e.target.value)}
                  placeholder="Facultatif"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setItemFormOpen(false);
                    setEditingItemId(null);
                  }}
                  className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  {editingItemId ? 'Enregistrer' : 'Ajouter'}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : subTab === 'carburant' ? (
        <FuelTrackerSection
          currentEstimatedOdometer={odometerInfo.estimatedOdometer}
          openScanSignal={fuelScanSignal}
        />
      ) : (
        /* ONGLET 3 : HISTORIQUE & FACTURES */
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Toutes' },
                  { id: 'reparations', label: 'Réparations diverses' },
                  { id: 'entretien', label: 'Entretien' },
                  { id: 'admin', label: 'Contrôle / Assur.' },
                ] as Array<{ id: HistoryFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setHistoryFilter(f.id)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    historyFilter === f.id
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {invoiceStats.coutParKm !== null && invoiceStats.totalTtc > 0 && (
              <span className="text-xs font-mono-nums text-slate-500 dark:text-slate-400">
                Coût entretien :{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {formatNumber(invoiceStats.coutParKm, 2)} €/km
                </strong>
              </span>
            )}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6 py-10 text-center space-y-3">
              <FileText className="mx-auto h-8 w-8 text-slate-400" />
              <div>
                <p className="font-semibold text-sm text-slate-800 dark:text-slate-200">
                  Aucune facture enregistrée
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Saisissez vos entretiens et réparations diverses avec montants HT/TTC : ils seront
                  automatiquement ajoutés à vos frais fixes ou ponctuels.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => openNewInvoiceModal({ category: 'reparation' })}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  Réparation diverse
                </button>
                <button
                  type="button"
                  onClick={() => openNewInvoiceModal({ category: 'revision' })}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Saisir une facture
                </button>
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200/80 dark:divide-slate-800">
              {filteredHistory.map((rec) => {
                const isConfirmDel = confirmDeleteInvoiceId === rec.id;
                return (
                  <li key={rec.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-white">
                            {rec.label}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                              rec.category === 'reparation'
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                            }`}
                          >
                            {MAINTENANCE_CATEGORY_LABELS[rec.category]}
                          </span>
                          {rec.targetExpenseType !== 'aucune' && (
                            <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                              →{' '}
                              {rec.targetExpenseType === 'fixe'
                                ? 'Frais fixe'
                                : 'Dépense ponctuelle'}
                              {rec.expenseBasis ? ` (${rec.expenseBasis})` : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {formatMaintenanceDateFr(rec.date)}
                          {typeof rec.km === 'number'
                            ? ` · ${formatNumber(rec.km, 0)} km`
                            : ''}
                          {rec.garage ? ` · ${rec.garage}` : ''}
                          {rec.numeroFacture ? ` · Fact. ${rec.numeroFacture}` : ''}
                        </p>
                        {rec.notes && (
                          <p className="text-[11px] italic text-slate-500 dark:text-slate-400">
                            {rec.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-start gap-3 shrink-0">
                        <div className="text-right font-mono-nums">
                          <p className="text-base font-extrabold text-slate-900 dark:text-white">
                            {formatEuro(rec.montantTtc)} TTC
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            HT {formatEuro(rec.montantHt)} · TVA {formatNumber(rec.tvaPct, 1)}%
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditInvoiceModal(rec)}
                            aria-label={`Modifier ${rec.label}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteInvoiceId(rec.id);
                              setAlsoDeleteFinanceRow(
                                Boolean(rec.linkedExpenseId && rec.targetExpenseType !== 'aucune')
                              );
                            }}
                            aria-label={`Supprimer ${rec.label}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-red-500/15 hover:text-red-500 dark:text-slate-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {isConfirmDel && (
                      <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-1">
                          <p className="font-semibold text-red-600 dark:text-red-400">
                            Supprimer cette facture de l&apos;historique ?
                          </p>
                          {rec.linkedExpenseId && rec.targetExpenseType !== 'aucune' && (
                            <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={alsoDeleteFinanceRow}
                                onChange={(e) => setAlsoDeleteFinanceRow(e.target.checked)}
                                className="rounded border-slate-400"
                              />
                              Supprimer aussi la ligne liée dans mes Finances
                            </label>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteInvoiceId(null)}
                            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Annuler
                          </button>
                          <button
                            type="button"
                            disabled={deletingInvoiceId === rec.id}
                            onClick={() => void handleConfirmDeleteInvoice(rec)}
                            className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-500 disabled:opacity-60"
                          >
                            {deletingInvoiceId === rec.id ? 'Suppression...' : 'Supprimer'}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* MODALE SAISIE FACTURE HT / TTC & RÉPARATION DIVERSE */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {invCategory === 'reparation' ? (
                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                ) : (
                  <FileText className="h-5 w-5 text-emerald-500" />
                )}
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {editingInvoice
                    ? 'Modifier la facture'
                    : invCategory === 'reparation'
                      ? 'Ajouter une réparation diverse'
                      : 'Saisir une facture véhicule'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInvoiceModalOpen(false);
                  setEditingInvoice(null);
                  setErrorMsg(null);
                }}
                aria-label="Fermer"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSaveInvoice} className="mt-4 space-y-4">
              {!editingInvoice && (
                <ReceiptScanStrip
                  hint="entretien"
                  title="Scanner une facture garage / entretien"
                  subtitle="Lit la catégorie, le km, le garage, la date, le HT, la TVA et le TTC."
                  onScanned={(receipt: ScannedExpenseReceipt) => {
                    setErrorMsg(null);
                    setInvCategory(receipt.maintenanceCategory || 'reparation');
                    if (receipt.label) setInvLabel(receipt.label);
                    if (receipt.date) setInvDate(receipt.date);
                    if (typeof receipt.km === 'number' && receipt.km > 0) {
                      setInvKm(String(receipt.km));
                    }
                    const nextTva =
                      typeof receipt.tvaPct === 'number' && receipt.tvaPct >= 0
                        ? receipt.tvaPct
                        : receipt.docType === 'assurance'
                          ? 0
                          : 20;
                    setInvTvaPct(nextTva);
                    if (typeof receipt.montantHt === 'number' && receipt.montantHt > 0) {
                      setInvHt(receipt.montantHt.toFixed(2));
                    }
                    if (typeof receipt.montantTtc === 'number' && receipt.montantTtc > 0) {
                      setInvTtc(receipt.montantTtc.toFixed(2));
                      setInvLastEdited('ttc');
                    } else if (typeof receipt.montantHt === 'number' && receipt.montantHt > 0) {
                      setInvTtc(roundEuro(receipt.montantHt * (1 + nextTva / 100)).toFixed(2));
                      setInvLastEdited('ht');
                    }
                    if (receipt.fournisseur) setInvGarage(receipt.fournisseur);
                    if (receipt.numeroFacture) setInvNumero(receipt.numeroFacture);
                    setInvTarget(
                      receipt.suggestedTarget === 'fixe'
                        ? 'fixe'
                        : getDefaultExpenseTargetForCategory(receipt.maintenanceCategory || 'reparation')
                    );
                  }}
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Rappel lié (facultatif)
                  </label>
                  <select
                    value={invItemId}
                    onChange={(e) => handleInvoiceItemLinkChange(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  >
                    <option value="">Aucun (ex : réparation diverse)</option>
                    {savedState.items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Catégorie
                  </label>
                  <select
                    value={invCategory}
                    onChange={(e) =>
                      handleInvoiceCategoryChange(e.target.value as MaintenanceCategory)
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {(Object.keys(MAINTENANCE_CATEGORY_LABELS) as MaintenanceCategory[]).map(
                      (cat) => (
                        <option key={cat} value={cat}>
                          {MAINTENANCE_CATEGORY_LABELS[cat]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Intitulé / Réparation effectuée
                </label>
                <input
                  type="text"
                  required
                  value={invLabel}
                  onChange={(e) => setInvLabel(e.target.value)}
                  placeholder={
                    invCategory === 'reparation'
                      ? 'Ex : Remplacement pare-brise, embrayage, batterie...'
                      : 'Ex : Vidange 5W30 + filtres'
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Date de facture
                  </label>
                  <input
                    type="date"
                    required
                    value={invDate}
                    onChange={(e) => setInvDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Kilométrage (km)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={invKm}
                    onChange={(e) => setInvKm(e.target.value)}
                    placeholder="124500"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                    Met à jour automatiquement le compteur véhicule estimé.
                  </p>
                </div>
              </div>

              {/* Bloc HT / TVA / TTC */}
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Montants facture (HT / TTC)
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                      TVA
                    </span>
                    {TVA_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleTvaChange(pct)}
                        className={`rounded-md px-2 py-1 font-mono-nums text-[11px] font-semibold transition-colors ${
                          invTvaPct === pct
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
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Montant HT (€)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={invHt}
                      onChange={(e) => handleHtChange(e.target.value)}
                      placeholder="150.00"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Montant TTC (€)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={invTtc}
                      onChange={(e) => handleTtcChange(e.target.value)}
                      placeholder="180.00"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <p className="text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
                  TVA calculée ({formatNumber(invTvaPct, 1)} %) :{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {formatEuro(computedTvaEuro)}
                  </strong>
                </p>
                {computedTvaEuro > 0 && (
                  <p
                    className={`text-[11px] leading-snug ${
                      !settings.tvaApplicable
                        ? 'text-slate-500 dark:text-slate-400'
                        : isMicroFiscalStatus(settings.statutFiscal)
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {!settings.tvaApplicable
                      ? 'Option TVA désactivée : non comptabilisée en TVA récupérable.'
                      : isMicroFiscalStatus(settings.statutFiscal)
                        ? 'Micro-entreprise : récupérable uniquement si vous dépassez le seuil de TVA (41 250 € immédiat / 37 500 € l’année suivante) ou en option volontaire.'
                        : `Ajoutée automatiquement à votre TVA récupérable (− ${formatEuro(computedTvaEuro)}).`}
                  </p>
                )}
              </div>

              {/* Remontée automatique dans Finances */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  Remontée automatique dans mes Finances
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'ponctuelle', label: 'Dépense ponctuelle' },
                      { id: 'fixe', label: 'Frais fixe' },
                      { id: 'aucune', label: 'Historique seul' },
                    ] as Array<{ id: MaintenanceExpenseTarget; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setInvTarget(opt.id)}
                      className={`min-h-[36px] rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                        invTarget === opt.id
                          ? 'bg-emerald-500 text-slate-950'
                          : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-[#0B1221]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {invTarget !== 'aucune' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      Montant envoyé en Finances :{' '}
                      <strong className="font-mono-nums">
                        {formatEuro(syncedPreviewAmount)} {invBasis}
                      </strong>
                    </span>
                    <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
                      {(['HT', 'TTC'] as MaintenanceExpenseBasis[]).map((basis) => (
                        <button
                          key={basis}
                          type="button"
                          onClick={() => setInvBasis(basis)}
                          className={`px-2.5 py-1 ${
                            invBasis === basis
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-white dark:bg-[#0B1221] text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {basis}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {invCategory === 'assurance' && invTarget === 'fixe' && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Frais fixe reconduit chaque mois : saisissez la mensualité, ou choisissez
                    « Dépense ponctuelle » pour une prime annuelle.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Garage / Fournisseur (facultatif)
                  </label>
                  <input
                    type="text"
                    value={invGarage}
                    onChange={(e) => setInvGarage(e.target.value)}
                    placeholder="Ex : Norauto, Garage du Centre"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    N° de facture (facultatif)
                  </label>
                  <input
                    type="text"
                    value={invNumero}
                    onChange={(e) => setInvNumero(e.target.value)}
                    placeholder="Ex : FA-2026-042"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Notes (facultatif)
                </label>
                <input
                  type="text"
                  value={invNotes}
                  onChange={(e) => setInvNotes(e.target.value)}
                  placeholder="Garantie, pièces remplacées..."
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={savingInvoice}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                {savingInvoice
                  ? 'Enregistrement...'
                  : editingInvoice
                    ? 'Mettre à jour la facture'
                    : 'Enregistrer la facture'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
