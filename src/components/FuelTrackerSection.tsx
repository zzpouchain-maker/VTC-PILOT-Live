import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Droplets,
  Fuel,
  Gauge,
  ImagePlus,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { FINANCES_UPDATED_EVENT } from './MonthlyGoalProjection';
import { useAuth } from '../hooks/useAuth';
import { useDriverSettings } from '../hooks/useDriverSettings';
import { useEntitlements } from '../hooks/useEntitlements';
import { formatEuro, formatNumber, todayIsoDate } from '../lib/format';
import {
  buildFuelExpenseLabel,
  compressReceiptImage,
  computeFuelSummary,
  FUEL_TYPE_OPTIONS,
  generateFuelId,
  normalizeFuelLogs,
  recomputeFuelMetrics,
  round2,
  round3,
} from '../lib/fuelLog';
import {
  formatMaintenanceDateFr,
  normalizeMaintenanceState,
  syncOdometerWithReading,
} from '../lib/maintenance';
import { supabase } from '../lib/supabase';
import {
  generateTvaEntryId,
  isMicroFiscalStatus,
  roundEuro2,
  TVA_RATE_OPTIONS,
} from '../lib/tvaDeductible';
import {
  DeductibleTvaEntry,
  FuelFillUpRecord,
  MaintenanceExpenseBasis,
} from '../types/vtc';

interface FuelTrackerSectionProps {
  currentEstimatedOdometer?: number;
  openScanSignal?: number;
}

interface ScannedReceiptPayload {
  isFuelReceipt?: boolean;
  date?: string | null;
  station?: string | null;
  carburant?: string | null;
  litres?: number | null;
  prixLitre?: number | null;
  montantHt?: number | null;
  tvaPct?: number | null;
  montantTva?: number | null;
  montantTtc?: number | null;
  numeroTicket?: string | null;
}

function toIsoNoon(dateYmd: string): string {
  const parsed = new Date(`${dateYmd || todayIsoDate()}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

export const FuelTrackerSection: React.FC<FuelTrackerSectionProps> = ({
  currentEstimatedOdometer = 0,
  openScanSignal = 0,
}) => {
  const { user } = useAuth();
  const { settings, updateSettings } = useDriverSettings();
  const {
    isFeatureUnlocked,
    getOcrQuotaStatus,
    consumeOcrQuota,
    syncOcrQuotaFromServer,
    openPaywall,
  } = useEntitlements();
  const receiptOcrUnlocked = isFeatureUnlocked('ocr_justificatifs');
  const receiptOcrQuota = getOcrQuotaStatus('ocr_justificatifs');
  const canScanFuelNow = receiptOcrUnlocked && !receiptOcrQuota.exhausted;

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const odometerInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignalRef = useRef<number>(openScanSignal);

  const [scanning, setScanning] = useState(false);
  const [scanPreviewUrl, setScanPreviewUrl] = useState<string | null>(null);
  const [scanBannerNote, setScanBannerNote] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<'conso' | 'prix'>('conso');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingRecord, setEditingRecord] = useState<FuelFillUpRecord | null>(null);
  const [modalPreviewUrl, setModalPreviewUrl] = useState<string | null>(null);
  const [ocrWarning, setOcrWarning] = useState<string | null>(null);

  // Form fields
  const [fDate, setFDate] = useState(todayIsoDate());
  const [fOdometre, setFOdometre] = useState('');
  const [fStation, setFStation] = useState('');
  const [fCarburant, setFCarburant] = useState('Gazole');
  const [fLitres, setFLitres] = useState('');
  const [fPrixLitre, setFPrixLitre] = useState('');
  const [fHt, setFHt] = useState('');
  const [fTvaPct, setFTvaPct] = useState<number>(20);
  const [fTtc, setFTtc] = useState('');
  const [fLastAmountEdit, setFLastAmountEdit] = useState<'ht' | 'ttc'>('ttc');
  const [fNumeroTicket, setFNumeroTicket] = useState('');
  const [fPleinComplet, setFPleinComplet] = useState(true);
  const [fSyncFinances, setFSyncFinances] = useState(true);
  const [fBasis, setFBasis] = useState<MaintenanceExpenseBasis>('TTC');

  // Inline delete confirm
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [alsoDeleteFinance, setAlsoDeleteFinance] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const isMicro = isMicroFiscalStatus(settings.statutFiscal);
  const defaultBasis: MaintenanceExpenseBasis =
    !isMicro && settings.tvaApplicable ? 'HT' : 'TTC';

  const rawLogs = useMemo(
    () => normalizeFuelLogs(settings.pleinsCarburant),
    [settings.pleinsCarburant]
  );

  const logs = useMemo(() => recomputeFuelMetrics(rawLogs), [rawLogs]);
  const summary = useMemo(() => computeFuelSummary(logs), [logs]);

  const latestRecordedOdo = useMemo(() => {
    let maxOdo = Math.max(0, Math.round(currentEstimatedOdometer));
    for (const rec of logs) {
      if (rec.odometreKm > maxOdo) maxOdo = rec.odometreKm;
    }
    return maxOdo;
  }, [currentEstimatedOdometer, logs]);

  const notify = useCallback((msg: string) => {
    setErrorMsg(null);
    setFeedback(msg);
    window.setTimeout(() => {
      setFeedback((curr) => (curr === msg ? null : curr));
    }, 4500);
  }, []);

  // Respond when parent page hero requests opening the scanner
  useEffect(() => {
    if (openScanSignal !== lastSignalRef.current) {
      lastSignalRef.current = openScanSignal;
      if (canScanFuelNow) {
        cameraInputRef.current?.click();
      } else {
        openPaywall('ocr_justificatifs');
      }
    }
  }, [openScanSignal, canScanFuelNow, openPaywall]);

  // Autofocus odometer field when OCR opens confirmation modal
  useEffect(() => {
    if (modalOpen && !editingRecord) {
      const timer = window.setTimeout(() => {
        odometerInputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [modalOpen, editingRecord]);

  // Bidirectional fuel math helpers
  const recomputeAmountsFromTtc = useCallback((ttcNum: number, tvaPct: number) => {
    if (!Number.isFinite(ttcNum) || ttcNum <= 0) return '';
    return round2(ttcNum / (1 + tvaPct / 100)).toFixed(2);
  }, []);

  const recomputeAmountsFromHt = useCallback((htNum: number, tvaPct: number) => {
    if (!Number.isFinite(htNum) || htNum <= 0) return '';
    return round2(htNum * (1 + tvaPct / 100)).toFixed(2);
  }, []);

  const handleLitresChange = (val: string) => {
    setFLitres(val);
    const l = Number(val);
    const p = Number(fPrixLitre);
    const ttc = Number(fTtc);
    if (val.trim() && Number.isFinite(l) && l > 0) {
      if (Number.isFinite(p) && p > 0) {
        const nextTtc = round2(l * p);
        setFTtc(nextTtc.toFixed(2));
        setFHt(recomputeAmountsFromTtc(nextTtc, fTvaPct));
        setFLastAmountEdit('ttc');
      } else if (Number.isFinite(ttc) && ttc > 0) {
        setFPrixLitre(round3(ttc / l).toFixed(3));
      }
    }
  };

  const handlePrixLitreChange = (val: string) => {
    setFPrixLitre(val);
    const p = Number(val);
    const l = Number(fLitres);
    const ttc = Number(fTtc);
    if (val.trim() && Number.isFinite(p) && p > 0) {
      if (Number.isFinite(l) && l > 0) {
        const nextTtc = round2(l * p);
        setFTtc(nextTtc.toFixed(2));
        setFHt(recomputeAmountsFromTtc(nextTtc, fTvaPct));
        setFLastAmountEdit('ttc');
      } else if (Number.isFinite(ttc) && ttc > 0) {
        setFLitres(round2(ttc / p).toFixed(2));
      }
    }
  };

  const handleHtChange = (val: string) => {
    setFHt(val);
    setFLastAmountEdit('ht');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setFTtc('');
      return;
    }
    const nextTtc = recomputeAmountsFromHt(num, fTvaPct);
    setFTtc(nextTtc);
    const l = Number(fLitres);
    if (nextTtc && Number.isFinite(l) && l > 0) {
      setFPrixLitre(round3(Number(nextTtc) / l).toFixed(3));
    }
  };

  const handleTtcChange = (val: string) => {
    setFTtc(val);
    setFLastAmountEdit('ttc');
    const num = Number(val);
    if (!val.trim() || !Number.isFinite(num) || num < 0) {
      setFHt('');
      return;
    }
    setFHt(recomputeAmountsFromTtc(num, fTvaPct));
    const l = Number(fLitres);
    if (num > 0 && Number.isFinite(l) && l > 0) {
      setFPrixLitre(round3(num / l).toFixed(3));
    }
  };

  const handleTvaChange = (nextPct: number) => {
    setFTvaPct(nextPct);
    if (fLastAmountEdit === 'ht') {
      const htNum = Number(fHt);
      if (fHt.trim() && Number.isFinite(htNum) && htNum > 0) {
        setFTtc(recomputeAmountsFromHt(htNum, nextPct));
      }
    } else {
      const ttcNum = Number(fTtc);
      if (fTtc.trim() && Number.isFinite(ttcNum) && ttcNum > 0) {
        setFHt(recomputeAmountsFromTtc(ttcNum, nextPct));
      }
    }
  };

  const openManualModal = () => {
    setEditingRecord(null);
    setErrorMsg(null);
    setOcrWarning(null);
    setModalPreviewUrl(null);
    setFDate(todayIsoDate());
    setFOdometre('');
    setFStation('');
    setFCarburant('Gazole');
    setFLitres('');
    setFPrixLitre(settings.prixCarburant > 0 ? settings.prixCarburant.toFixed(3) : '');
    setFHt('');
    setFTvaPct(20);
    setFTtc('');
    setFLastAmountEdit('ttc');
    setFNumeroTicket('');
    setFPleinComplet(true);
    setFSyncFinances(true);
    setFBasis(defaultBasis);
    setModalOpen(true);
  };

  const openEditModal = (rec: FuelFillUpRecord) => {
    setEditingRecord(rec);
    setErrorMsg(null);
    setOcrWarning(null);
    setModalPreviewUrl(null);
    setFDate(rec.date || todayIsoDate());
    setFOdometre(rec.odometreKm > 0 ? String(rec.odometreKm) : '');
    setFStation(rec.station ?? '');
    setFCarburant(rec.carburant ?? 'Gazole');
    setFLitres(rec.litres > 0 ? rec.litres.toFixed(2) : '');
    setFPrixLitre(rec.prixLitre > 0 ? rec.prixLitre.toFixed(3) : '');
    setFHt(rec.montantHt > 0 ? rec.montantHt.toFixed(2) : '');
    setFTvaPct(typeof rec.tvaPct === 'number' ? rec.tvaPct : 20);
    setFTtc(rec.montantTtc > 0 ? rec.montantTtc.toFixed(2) : '');
    setFLastAmountEdit('ttc');
    setFNumeroTicket(rec.numeroTicket ?? '');
    setFPleinComplet(rec.pleinComplet);
    setFSyncFinances(Boolean(rec.linkedExpenseId || rec.syncedAmount));
    setFBasis(rec.expenseBasis ?? defaultBasis);
    setModalOpen(true);
  };

  const handleReceiptSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (getOcrQuotaStatus('ocr_justificatifs').exhausted) {
      openPaywall('ocr_justificatifs');
      return;
    }

    setErrorMsg(null);
    setScanBannerNote(null);
    setScanning(true);

    try {
      const { base64, mimeType, previewUrl } = await compressReceiptImage(file);
      setScanPreviewUrl(previewUrl);

      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) {
        throw new Error('Votre session a expiré. Reconnectez-vous pour scanner un ticket.');
      }

      const response = await fetch('/api/scan-fuel-receipt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
        }),
      });

      const rawText = await response.text();
      let payload: {
        receipt?: ScannedReceiptPayload;
        error?: string;
        quota?: { unlimited?: boolean; used?: number; date?: string };
      } = {};
      try {
        payload = JSON.parse(rawText) as {
          receipt?: ScannedReceiptPayload;
          error?: string;
          quota?: { unlimited?: boolean; used?: number; date?: string };
        };
      } catch {
        payload = { error: `Réponse invalide du serveur (${response.status}).` };
      }

      if (
        payload.quota &&
        !payload.quota.unlimited &&
        typeof payload.quota.used === 'number'
      ) {
        syncOcrQuotaFromServer('ocr_justificatifs', payload.quota.used, payload.quota.date);
      }

      if (!response.ok || !payload.receipt) {
        if (response.status === 429) {
          openPaywall('ocr_justificatifs');
        }
        throw new Error(payload.error || `Erreur lors du scan du ticket (${response.status}).`);
      }

      if (!payload.quota) {
        consumeOcrQuota('ocr_justificatifs');
      }
      const r = payload.receipt;

      setEditingRecord(null);
      setModalPreviewUrl(previewUrl);
      setFDate(r.date || todayIsoDate());
      setFOdometre('');
      setFStation(r.station || '');
      setFCarburant(
        r.carburant && FUEL_TYPE_OPTIONS.includes(r.carburant)
          ? r.carburant
          : r.carburant || 'Gazole'
      );
      setFLitres(typeof r.litres === 'number' && r.litres > 0 ? r.litres.toFixed(2) : '');
      setFPrixLitre(
        typeof r.prixLitre === 'number' && r.prixLitre > 0 ? r.prixLitre.toFixed(3) : ''
      );
      setFTvaPct(typeof r.tvaPct === 'number' && r.tvaPct >= 0 ? r.tvaPct : 20);
      setFHt(typeof r.montantHt === 'number' && r.montantHt > 0 ? r.montantHt.toFixed(2) : '');
      setFTtc(typeof r.montantTtc === 'number' && r.montantTtc > 0 ? r.montantTtc.toFixed(2) : '');
      setFLastAmountEdit('ttc');
      setFNumeroTicket(r.numeroTicket || '');
      setFPleinComplet(true);
      setFSyncFinances(true);
      setFBasis(defaultBasis);

      if (r.isFuelReceipt === false) {
        setOcrWarning(
          "Cette photo ne ressemble pas clairement à un ticket carburant. Vérifiez les champs avant d'enregistrer."
        );
      } else if (!r.litres || !r.montantTtc) {
        setOcrWarning(
          'Certains chiffres étaient difficiles à lire : complétez les champs manquants et renseignez votre compteur km.'
        );
      } else {
        setOcrWarning(null);
      }

      setScanBannerNote('Ticket analysé : vérifiez les infos et saisissez votre compteur km.');
      setModalOpen(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Impossible d'analyser ce ticket. Réessayez ou utilisez la saisie manuelle."
      );
    } finally {
      setScanning(false);
    }
  };

  const parsedLitres = Number(fLitres) || 0;
  const parsedPrixLitre = Number(fPrixLitre) || 0;
  const parsedHt = Number(fHt) || 0;
  const parsedTtc = Number(fTtc) || 0;
  const computedTvaEuro = roundEuro2(Math.max(0, parsedTtc - parsedHt));
  const syncedPreviewAmount = fBasis === 'HT' ? parsedHt : parsedTtc;

  // Save fuel fill-up + auto-sync everything
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const odoVal = Math.round(Number(fOdometre));
    if (!Number.isFinite(odoVal) || odoVal <= 0) {
      setErrorMsg('Renseignez votre compteur kilométrique actuel (ex : 124 850 km).');
      return;
    }
    if (parsedLitres <= 0) {
      setErrorMsg('Indiquez la quantité en litres (supérieure à 0).');
      return;
    }
    if (parsedTtc <= 0 && parsedHt <= 0) {
      setErrorMsg('Indiquez le montant HT ou TTC du plein.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);

    try {
      const amountTtc = round2(parsedTtc > 0 ? parsedTtc : parsedHt * (1 + fTvaPct / 100));
      const amountHt = round2(parsedHt > 0 ? parsedHt : amountTtc / (1 + fTvaPct / 100));
      const unitPrice = round3(
        parsedPrixLitre > 0 ? parsedPrixLitre : amountTtc / parsedLitres
      );
      const tvaMontant = roundEuro2(Math.max(0, amountTtc - amountHt));
      const amountForFinance = round2(fBasis === 'HT' ? amountHt : amountTtc);
      const expenseLabel = buildFuelExpenseLabel({
        station: fStation,
        carburant: fCarburant,
        litres: parsedLitres,
      });
      const isoDate = toIsoNoon(fDate);

      let nextLinkedExpenseId: string | null = editingRecord?.linkedExpenseId ?? null;

      if (fSyncFinances) {
        if (nextLinkedExpenseId) {
          const { error: updErr } = await supabase
            .from('depense_ponctuelle')
            .update({
              libelle: expenseLabel,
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
              libelle: expenseLabel,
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
      } else if (editingRecord?.linkedExpenseId) {
        const { error: delErr } = await supabase
          .from('depense_ponctuelle')
          .delete()
          .eq('id', editingRecord.linkedExpenseId)
          .eq('user_id', user.id);
        if (delErr) {
          throw new Error(`Impossible de retirer l'ancienne dépense ponctuelle : ${delErr.message}`);
        }
        nextLinkedExpenseId = null;
      }

      const newRecord: FuelFillUpRecord = {
        id: editingRecord?.id ?? generateFuelId(),
        date: fDate || todayIsoDate(),
        odometreKm: odoVal,
        litres: round2(parsedLitres),
        prixLitre: unitPrice,
        carburant: fCarburant.trim() || undefined,
        station: fStation.trim() || undefined,
        numeroTicket: fNumeroTicket.trim() || undefined,
        montantHt: amountHt,
        tvaPct: fTvaPct,
        montantTva: tvaMontant,
        montantTtc: amountTtc,
        pleinComplet: fPleinComplet,
        linkedExpenseId: nextLinkedExpenseId,
        expenseBasis: fBasis,
        syncedAmount: fSyncFinances ? amountForFinance : null,
        createdAt: editingRecord?.createdAt ?? new Date().toISOString(),
      };

      const merged = editingRecord
        ? rawLogs.map((r) => (r.id === editingRecord.id ? newRecord : r))
        : [newRecord, ...rawLogs];

      const recomputedLogs = recomputeFuelMetrics(merged);
      const nextSummary = computeFuelSummary(recomputedLogs);

      // Sync deductible VAT entry linked to the expense (or standalone if Finances sync off)
      const prevExpenseId = editingRecord?.linkedExpenseId ?? null;
      const existingTvaEntries = settings.tvaDeductibleEntries ?? [];
      const cleanedTva = existingTvaEntries.filter(
        (entry) =>
          entry.linkedMaintenanceId !== newRecord.id &&
          !(prevExpenseId && entry.linkedExpenseId === prevExpenseId) &&
          !(nextLinkedExpenseId && entry.linkedExpenseId === nextLinkedExpenseId)
      );

      const nextTvaEntries: DeductibleTvaEntry[] =
        tvaMontant > 0
          ? [
              {
                id: generateTvaEntryId(),
                sourceType: fSyncFinances ? 'ponctuelle' : 'entretien',
                linkedExpenseId: fSyncFinances ? nextLinkedExpenseId : null,
                linkedMaintenanceId: newRecord.id,
                label: expenseLabel,
                date: newRecord.date,
                montantHt: amountHt,
                tvaPct: fTvaPct,
                montantTva: tvaMontant,
                montantTtc: amountTtc,
              },
              ...cleanedTva,
            ]
          : cleanedTva;

      // Sync vehicle estimated odometer (never rewinding from older backdated receipts)
      const currentMaint = normalizeMaintenanceState(settings.entretienVehicule);
      const isCorrectingActiveOdo = Boolean(
        editingRecord && editingRecord.odometreKm === currentMaint.odometreKm
      );
      const odoSync = syncOdometerWithReading(
        currentMaint,
        odoVal,
        currentEstimatedOdometer,
        newRecord.date,
        isCorrectingActiveOdo
      );
      const nextMaint = odoSync.state;

      const patch: Parameters<typeof updateSettings>[0] = {
        pleinsCarburant: recomputedLogs,
        tvaDeductibleEntries: nextTvaEntries,
        entretienVehicule: nextMaint,
      };
      if (nextSummary.latestPrixLitre && nextSummary.latestPrixLitre > 0) {
        patch.prixCarburant = nextSummary.latestPrixLitre;
      }
      if (nextSummary.avgConsoL100 && nextSummary.avgConsoL100 > 0) {
        patch.consommation = nextSummary.avgConsoL100;
      }

      updateSettings(patch);
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));

      setModalOpen(false);
      setEditingRecord(null);
      setModalPreviewUrl(null);
      setScanPreviewUrl(null);
      setScanBannerNote(null);

      const parts: string[] = [
        `Plein de ${formatNumber(newRecord.litres, 1)} L enregistré`,
        `prix/L réglé à ${formatNumber(unitPrice, 3)} €`,
      ];
      if (odoSync.updated) {
        parts.push(`compteur mis à jour à ${formatNumber(odoVal, 0)} km`);
      }
      if (nextSummary.avgConsoL100) {
        parts.push(`conso moy. ${formatNumber(nextSummary.avgConsoL100, 1)} L/100`);
      }
      if (fSyncFinances) {
        parts.push(`dépense ${formatEuro(amountForFinance)} ${fBasis} ajoutée`);
      }
      notify(`${parts.join(' · ')}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde du plein.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (rec: FuelFillUpRecord) => {
    if (!user) return;
    setDeletingId(rec.id);
    setErrorMsg(null);
    try {
      if (alsoDeleteFinance && rec.linkedExpenseId) {
        const { error: delErr } = await supabase
          .from('depense_ponctuelle')
          .delete()
          .eq('id', rec.linkedExpenseId)
          .eq('user_id', user.id);
        if (delErr) {
          throw new Error(`Suppression dans Finances impossible : ${delErr.message}`);
        }
      }

      const remaining = recomputeFuelMetrics(rawLogs.filter((r) => r.id !== rec.id));
      const nextSummary = computeFuelSummary(remaining);

      const nextTvaEntries = (settings.tvaDeductibleEntries ?? []).filter(
        (entry) =>
          entry.linkedMaintenanceId !== rec.id &&
          !(rec.linkedExpenseId && entry.linkedExpenseId === rec.linkedExpenseId)
      );

      const patch: Parameters<typeof updateSettings>[0] = {
        pleinsCarburant: remaining,
        tvaDeductibleEntries: nextTvaEntries,
      };
      if (nextSummary.latestPrixLitre && nextSummary.latestPrixLitre > 0) {
        patch.prixCarburant = nextSummary.latestPrixLitre;
      }
      if (nextSummary.avgConsoL100 && nextSummary.avgConsoL100 > 0) {
        patch.consommation = nextSummary.avgConsoL100;
      }

      updateSettings(patch);
      window.dispatchEvent(new CustomEvent(FINANCES_UPDATED_EVENT));
      setConfirmDeleteId(null);
      notify('Plein supprimé et moyennes recalculées.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setDeletingId(null);
    }
  };

  // Chart data (chronological, up to last 10 points)
  const chartPoints = useMemo(() => {
    const chrono = [...logs].reverse();
    if (chartMetric === 'conso') {
      return chrono
        .filter((r) => typeof r.consoReelleL100 === 'number' && r.consoReelleL100 > 0)
        .slice(-10)
        .map((r) => ({
          id: r.id,
          label: r.date.slice(5).split('-').reverse().join('/'),
          value: r.consoReelleL100 as number,
          sub: `${formatNumber(r.kmParcourus || 0, 0)} km`,
        }));
    }
    return chrono
      .filter((r) => r.prixLitre > 0)
      .slice(-10)
      .map((r) => ({
        id: r.id,
        label: r.date.slice(5).split('-').reverse().join('/'),
        value: r.prixLitre,
        sub: r.station || '',
      }));
  }, [logs, chartMetric]);

  const chartBounds = useMemo(() => {
    if (chartPoints.length === 0) return { min: 0, max: 1 };
    const vals = chartPoints.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = max === min ? Math.max(0.2, max * 0.1) : (max - min) * 0.25;
    return { min: Math.max(0, min - pad), max: max + pad };
  }, [chartPoints]);

  return (
    <div className="space-y-5">
      {/* Hidden native inputs for camera & gallery */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleReceiptSelected(e)}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleReceiptSelected(e)}
        className="hidden"
      />

      {/* Zone de scan ticket carburant */}
      <section className="rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/10 via-white to-emerald-500/5 dark:from-cyan-500/10 dark:via-[#111C33] dark:to-emerald-500/10 p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 border border-cyan-500/30">
              <Fuel className="h-6 w-6" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Scan ticket carburant &amp; suivi consommation
                </h2>
                <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-700 dark:text-cyan-300">
                  <Sparkles className="h-3 w-3" />
                  OCR Auto
                </span>
                {!receiptOcrUnlocked && (
                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                    <Lock className="h-2.5 w-2.5" />
                    PREMIUM
                  </span>
                )}
                {receiptOcrUnlocked && !receiptOcrQuota.unlimited && (
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono-nums text-[9px] font-bold ${
                      receiptOcrQuota.exhausted
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    }`}
                  >
                    {receiptOcrQuota.remaining}/{receiptOcrQuota.limit} scan
                    {receiptOcrQuota.limit > 1 ? 's' : ''} / jour
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Prenez en photo votre ticket de pompe : l&apos;app lit la station, les litres, le
                prix/L, le HT, la TVA et le TTC. Saisissez ensuite votre compteur km pour mettre à
                jour automatiquement votre{' '}
                <strong className="text-slate-900 dark:text-white">consommation réelle</strong>,
                vos <strong className="text-slate-900 dark:text-white">dépenses ponctuelles</strong>,
                le <strong className="text-slate-900 dark:text-white">prix au litre</strong> et la{' '}
                <strong className="text-slate-900 dark:text-white">TVA récupérable</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={scanning}
              onClick={() =>
                canScanFuelNow
                  ? cameraInputRef.current?.click()
                  : openPaywall('ocr_justificatifs')
              }
              className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 shadow-sm hover:bg-emerald-400 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {scanning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : !canScanFuelNow ? (
                <Lock className="h-4 w-4" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
              {scanning ? 'Analyse...' : 'Scanner un ticket'}
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() =>
                canScanFuelNow
                  ? galleryInputRef.current?.click()
                  : openPaywall('ocr_justificatifs')
              }
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {!canScanFuelNow ? (
                <Lock className="h-4 w-4 text-amber-500" />
              ) : (
                <ImagePlus className="h-4 w-4" />
              )}
              Importer photo
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={openManualModal}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1221] px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Manuel
            </button>
          </div>
        </div>

        {/* Etat d'analyse en cours */}
        {scanning && (
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-cyan-500/35 bg-white/80 dark:bg-[#0B1221]/80 p-3.5">
            {scanPreviewUrl && (
              <img
                src={scanPreviewUrl}
                alt="Ticket carburant"
                className="h-14 w-14 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="flex items-center gap-2 text-xs font-bold text-cyan-700 dark:text-cyan-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Lecture automatique du ticket en cours...
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Extraction de la station, des litres, du prix unitaire, du HT, de la TVA et du TTC.
              </p>
            </div>
          </div>
        )}
      </section>

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {scanBannerNote && modalOpen && (
        <div className="flex items-center gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-4 py-2.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
          <Sparkles className="h-4 w-4 shrink-0" />
          <span>{scanBannerNote}</span>
        </div>
      )}

      {errorMsg && !modalOpen && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={openManualModal}
            className="shrink-0 underline font-bold hover:opacity-80"
          >
            Saisir manuellement
          </button>
        </div>
      )}

      {/* KPI Carburant */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Conso moyenne réelle</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {summary.avgConsoL100 !== null
              ? `${formatNumber(summary.avgConsoL100, 1)} L/100`
              : `${formatNumber(settings.consommation || 0, 1)} L/100`}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            {summary.avgConsoL100 !== null
              ? `Calculée sur ${summary.validConsoIntervals} plein${
                  summary.validConsoIntervals > 1 ? 's' : ''
                } complet${summary.validConsoIntervals > 1 ? 's' : ''}`
              : 'Valeur réglages (saisir 2 pleins complets)'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Prix moyen / litre</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-cyan-600 dark:text-cyan-400">
            {summary.avgPrixLitre !== null
              ? `${formatNumber(summary.avgPrixLitre, 3)} €/L`
              : `${formatNumber(settings.prixCarburant || 0, 3)} €/L`}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            {summary.latestPrixLitre !== null
              ? `Dernier plein : ${formatNumber(summary.latestPrixLitre, 3)} €/L`
              : 'Synchronisé avec vos réglages'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Total carburant (TTC)</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatEuro(summary.totalTtc)}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            {formatNumber(summary.totalLitres, 1)} L · TVA {formatEuro(summary.totalTva)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-4 sm:p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Coût réel au km</p>
          <p className="mt-1.5 font-mono-nums text-2xl font-bold text-amber-600 dark:text-amber-400">
            {summary.coutParKm !== null
              ? `${formatNumber(summary.coutParKm, 2)} €/km`
              : '—'}
          </p>
          <p className="mt-1 text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
            {summary.totalKmParcourus > 0
              ? `${formatNumber(summary.totalKmParcourus, 0)} km suivis`
              : `${summary.count} plein${summary.count > 1 ? 's' : ''} enregistré${
                  summary.count > 1 ? 's' : ''
                }`}
          </p>
        </div>
      </section>

      {/* Mini graphique évolution */}
      {chartPoints.length >= 2 && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-500" />
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Évolution sur les derniers pleins
              </h3>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setChartMetric('conso')}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  chartMetric === 'conso'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                L/100 km
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('prix')}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  chartMetric === 'prix'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                €/Litre
              </button>
            </div>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 items-end h-28 pt-4">
            {chartPoints.map((pt) => {
              const span = Math.max(0.01, chartBounds.max - chartBounds.min);
              const pct = Math.max(18, Math.min(100, ((pt.value - chartBounds.min) / span) * 100));
              const barColor =
                chartMetric === 'conso'
                  ? 'bg-emerald-500/80 hover:bg-emerald-400'
                  : 'bg-cyan-500/80 hover:bg-cyan-400';
              return (
                <div key={pt.id} className="flex flex-col items-center justify-end h-full gap-1">
                  <span className="font-mono-nums text-[10px] font-bold text-slate-700 dark:text-slate-200">
                    {chartMetric === 'conso'
                      ? formatNumber(pt.value, 1)
                      : formatNumber(pt.value, 2)}
                  </span>
                  <div
                    className={`w-full max-w-[34px] rounded-t-md transition-all ${barColor}`}
                    style={{ height: `${pct}%` }}
                    title={`${pt.label} : ${
                      chartMetric === 'conso'
                        ? `${formatNumber(pt.value, 2)} L/100 km`
                        : `${formatNumber(pt.value, 3)} €/L`
                    }${pt.sub ? ` (${pt.sub})` : ''}`}
                  />
                  <span className="font-mono-nums text-[10px] text-slate-400 dark:text-slate-500">
                    {pt.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tableau de suivi de la consommation */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#111C33] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-cyan-500" />
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Tableau de suivi de la consommation ({logs.length})
            </h3>
          </div>
          {summary.totalTtc > 0 && (
            <p className="text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
              Total HT <strong className="text-slate-800 dark:text-slate-200">{formatEuro(summary.totalHt)}</strong>{' '}
              · TVA <strong className="text-slate-800 dark:text-slate-200">{formatEuro(summary.totalTva)}</strong>
            </p>
          )}
        </div>

        {logs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-6 py-10 text-center space-y-3">
            <Fuel className="mx-auto h-9 w-9 text-slate-400" />
            <div>
              <p className="font-semibold text-sm text-slate-800 dark:text-slate-200">
                Aucun plein enregistré pour le moment
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Scannez votre premier ticket carburant (plein complet de référence), puis au plein
                suivant l&apos;appli calculera automatiquement votre vraie consommation en L/100 km.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  canScanFuelNow
                    ? cameraInputRef.current?.click()
                    : openPaywall('ocr_justificatifs')
                }
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                {!canScanFuelNow ? (
                  <Lock className="h-4 w-4" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                Scanner mon 1er ticket
              </button>
              <button
                type="button"
                onClick={openManualModal}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <Plus className="h-4 w-4" />
                Saisie manuelle
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full min-w-[760px] text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3">Date &amp; Station</th>
                  <th className="py-2.5 px-3 text-right">Compteur</th>
                  <th className="py-2.5 px-3 text-right">Litres</th>
                  <th className="py-2.5 px-3 text-right">Prix / L</th>
                  <th className="py-2.5 px-3 text-right">HT / TVA / TTC</th>
                  <th className="py-2.5 px-3 text-right">Conso réelle</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80 text-xs">
                {logs.map((rec) => {
                  const isConfirmDel = confirmDeleteId === rec.id;
                  const costPerKm =
                    rec.kmParcourus && rec.kmParcourus > 0
                      ? rec.montantTtc / rec.kmParcourus
                      : null;

                  return (
                    <React.Fragment key={rec.id}>
                      <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 pr-3 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono-nums font-bold text-slate-900 dark:text-white">
                              {formatMaintenanceDateFr(rec.date)}
                            </span>
                            {rec.carburant && (
                              <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                                {rec.carburant}
                              </span>
                            )}
                            {!rec.pleinComplet && (
                              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                Partiel
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{rec.station || 'Station non renseignée'}</span>
                            {rec.linkedExpenseId && (
                              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                → Dép. ponc. {rec.expenseBasis || 'TTC'}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right align-top font-mono-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {formatNumber(rec.odometreKm, 0)} km
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {rec.kmParcourus ? `+${formatNumber(rec.kmParcourus, 0)} km` : '—'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right align-top font-mono-nums font-semibold text-slate-800 dark:text-slate-100">
                          {formatNumber(rec.litres, 2)} L
                        </td>

                        <td className="py-3 px-3 text-right align-top font-mono-nums text-cyan-700 dark:text-cyan-300 font-semibold">
                          {formatNumber(rec.prixLitre, 3)} €
                        </td>

                        <td className="py-3 px-3 text-right align-top font-mono-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {formatEuro(rec.montantTtc)} TTC
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            HT {formatEuro(rec.montantHt)} · TVA {formatEuro(rec.montantTva)}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right align-top font-mono-nums">
                          {rec.consoReelleL100 ? (
                            <>
                              <div className="font-bold text-emerald-600 dark:text-emerald-400">
                                {formatNumber(rec.consoReelleL100, 1)} L/100
                              </div>
                              {costPerKm !== null && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {formatNumber(costPerKm, 2)} €/km
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500">
                              {rec.pleinComplet ? 'Réf. départ' : 'En attente'}
                            </span>
                          )}
                        </td>

                        <td className="py-3 pl-3 text-right align-top">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(rec)}
                              aria-label={`Modifier le plein du ${rec.date}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(rec.id);
                                setAlsoDeleteFinance(Boolean(rec.linkedExpenseId));
                              }}
                              aria-label={`Supprimer le plein du ${rec.date}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-red-500/15 hover:text-red-500 dark:text-slate-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isConfirmDel && (
                        <tr>
                          <td colSpan={7} className="pb-3">
                            <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="space-y-1">
                                <p className="font-semibold text-red-600 dark:text-red-400">
                                  Supprimer ce plein du {formatMaintenanceDateFr(rec.date)} ?
                                </p>
                                {rec.linkedExpenseId && (
                                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={alsoDeleteFinance}
                                      onChange={(e) => setAlsoDeleteFinance(e.target.checked)}
                                      className="rounded border-slate-400"
                                    />
                                    Supprimer aussi la dépense ponctuelle liée dans Finances
                                  </label>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  Annuler
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === rec.id}
                                  onClick={() => void handleConfirmDelete(rec)}
                                  className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-500 disabled:opacity-60"
                                >
                                  {deletingId === rec.id ? 'Suppression...' : 'Supprimer'}
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modale de validation post-scan & saisie compteur */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C33] p-5 sm:p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Fuel className="h-5 w-5 text-emerald-500" />
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {editingRecord
                    ? 'Modifier le plein carburant'
                    : modalPreviewUrl
                      ? 'Confirmer le ticket & compteur'
                      : 'Ajouter un plein carburant'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingRecord(null);
                  setModalPreviewUrl(null);
                  setOcrWarning(null);
                  setErrorMsg(null);
                }}
                aria-label="Fermer"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalPreviewUrl && (
              <div className="mt-3 flex items-center gap-3 rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-2.5">
                <img
                  src={modalPreviewUrl}
                  alt="Aperçu du ticket scanné"
                  className="h-14 w-14 rounded-lg object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                />
                <div className="min-w-0 text-xs">
                  <p className="font-bold text-cyan-700 dark:text-cyan-300 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    Infos extraites du ticket
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Vérifiez les montants puis saisissez le kilométrage affiché au tableau de bord.
                  </p>
                </div>
              </div>
            )}

            {ocrWarning && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{ocrWarning}</span>
              </div>
            )}

            {errorMsg && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              {/* Champ Compteur mis en avant */}
              <div className="rounded-xl border-2 border-emerald-500/50 bg-emerald-500/5 p-3.5 space-y-2">
                <label
                  htmlFor="fuel-odometer-input"
                  className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                >
                  <Gauge className="h-4 w-4" />
                  Compteur kilométrique actuel (km) *
                </label>
                <input
                  ref={odometerInputRef}
                  id="fuel-odometer-input"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  required
                  value={fOdometre}
                  onChange={(e) => setFOdometre(e.target.value)}
                  placeholder={
                    latestRecordedOdo > 0
                      ? `Ex : ${latestRecordedOdo + 480}`
                      : 'Ex : 124850'
                  }
                  className="w-full min-h-[46px] rounded-xl border border-emerald-500/40 bg-white dark:bg-[#0B1221] px-3.5 font-mono-nums text-base font-bold text-slate-900 dark:text-white focus:border-emerald-400 focus:outline-none"
                />
                {latestRecordedOdo > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-nums">
                    Dernier compteur connu : {formatNumber(latestRecordedOdo, 0)} km
                  </p>
                )}
                <label className="inline-flex items-center gap-2 pt-0.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fPleinComplet}
                    onChange={(e) => setFPleinComplet(e.target.checked)}
                    className="rounded border-slate-400"
                  />
                  <span>
                    <strong>Plein complet</strong> (recommandé pour calculer la vraie conso L/100 km)
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Date du plein
                  </label>
                  <input
                    type="date"
                    required
                    value={fDate}
                    onChange={(e) => setFDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Carburant
                  </label>
                  <select
                    value={FUEL_TYPE_OPTIONS.includes(fCarburant) ? fCarburant : 'Autre'}
                    onChange={(e) => setFCarburant(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {FUEL_TYPE_OPTIONS.map((ft) => (
                      <option key={ft} value={ft}>
                        {ft}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Station / enseigne
                  </label>
                  <input
                    type="text"
                    value={fStation}
                    onChange={(e) => setFStation(e.target.value)}
                    placeholder="Ex : TotalEnergies, Leclerc..."
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    N° ticket (facultatif)
                  </label>
                  <input
                    type="text"
                    value={fNumeroTicket}
                    onChange={(e) => setFNumeroTicket(e.target.value)}
                    placeholder="Ex : 004128"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Litres & Prix / L */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Volume (Litres) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.1"
                    required
                    value={fLitres}
                    onChange={(e) => handleLitresChange(e.target.value)}
                    placeholder="42.50"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    Prix au litre (€/L)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.001"
                    min="0.1"
                    value={fPrixLitre}
                    onChange={(e) => handlePrixLitreChange(e.target.value)}
                    placeholder="1.789"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Bloc HT / TVA / TTC */}
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Montants du ticket (HT / TTC)
                  </span>
                  <div className="inline-flex items-center gap-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                      TVA
                    </span>
                    {TVA_RATE_OPTIONS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => handleTvaChange(pct)}
                        className={`rounded-md px-2 py-1 font-mono-nums text-[11px] font-semibold transition-colors ${
                          fTvaPct === pct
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
                      Total HT (€)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      value={fHt}
                      onChange={(e) => handleHtChange(e.target.value)}
                      placeholder="63.36"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Total TTC (€) *
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      required
                      value={fTtc}
                      onChange={(e) => handleTtcChange(e.target.value)}
                      placeholder="76.03"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1221] px-3 font-mono-nums text-sm font-semibold text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <p className="text-[11px] font-mono-nums text-slate-500 dark:text-slate-400">
                  TVA ({formatNumber(fTvaPct, 1)} %) :{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {formatEuro(computedTvaEuro)}
                  </strong>
                </p>
                {computedTvaEuro > 0 && (
                  <p
                    className={`text-[11px] leading-snug ${
                      !settings.tvaApplicable
                        ? 'text-slate-500 dark:text-slate-400'
                        : isMicro
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {!settings.tvaApplicable
                      ? 'Option TVA désactivée : non comptabilisée en TVA récupérable.'
                      : isMicro
                        ? 'Micro-entreprise : TVA récupérable uniquement après dépassement du seuil (41 250 € immédiat / 37 500 € année suivante) ou option volontaire.'
                        : `Ajoutée automatiquement à votre TVA récupérable (− ${formatEuro(computedTvaEuro)}).`}
                  </p>
                )}
              </div>

              {/* Remontée automatique */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fSyncFinances}
                      onChange={(e) => setFSyncFinances(e.target.checked)}
                      className="rounded border-emerald-500"
                    />
                    Ajouter aux dépenses ponctuelles (Finances)
                  </label>
                  {fSyncFinances && (
                    <div className="inline-flex rounded-md border border-slate-300 dark:border-slate-700 overflow-hidden text-[11px] font-bold">
                      {(['HT', 'TTC'] as MaintenanceExpenseBasis[]).map((basis) => (
                        <button
                          key={basis}
                          type="button"
                          onClick={() => setFBasis(basis)}
                          className={`px-2 py-0.5 ${
                            fBasis === basis
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-white dark:bg-[#0B1221] text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {basis}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  À la validation : mise à jour auto de votre{' '}
                  <strong>conso moyenne (L/100 km)</strong>, du{' '}
                  <strong>prix au litre</strong>, du <strong>compteur véhicule</strong>
                  {fSyncFinances
                    ? `, et ajout de ${formatEuro(syncedPreviewAmount)} ${fBasis} dans vos dépenses ponctuelles.`
                    : '.'}
                </p>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors"
              >
                {saving
                  ? 'Mise à jour en cours...'
                  : editingRecord
                    ? 'Mettre à jour le plein'
                    : 'Valider le plein & tout mettre à jour'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
