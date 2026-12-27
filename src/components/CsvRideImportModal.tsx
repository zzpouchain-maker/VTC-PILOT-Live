import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { COURSE_VALIDATED_EVENT } from '../hooks/useAutoOcrBubble';
import { useDriverSettings } from '../hooks/useDriverSettings';
import {
  buildMappedCsvRides,
  buildSampleCsvContent,
  CSV_MAX_RIDES,
  CsvAmountMode,
  CsvColumnMapping,
  CsvPlatform,
  ExistingRideFingerprintSource,
  ParsedCsvDocument,
  readCsvFile,
} from '../lib/csvRideImport';
import { formatDateFr, formatEuro, formatNumber } from '../lib/format';
import { saveStoredPlatformCommission } from '../lib/platformRideCommission';
import { supabase } from '../lib/supabase';

interface CsvRideImportModalProps {
  onClose: () => void;
  onImported: () => void;
}

const MAPPING_FIELDS: Array<{ key: keyof CsvColumnMapping; label: string; required?: boolean }> = [
  { key: 'date', label: 'Date de la course', required: true },
  { key: 'amount', label: 'Montant / Gains', required: true },
  { key: 'commission', label: 'Commission (€)' },
  { key: 'distance', label: 'Distance (km)' },
  { key: 'duration', label: 'Durée (min)' },
  { key: 'depart', label: 'Départ' },
  { key: 'arrivee', label: 'Arrivée' },
  { key: 'platform', label: 'Plateforme' },
];

export const CsvRideImportModal: React.FC<CsvRideImportModalProps> = ({
  onClose,
  onImported,
}) => {
  const { user } = useAuth();
  const { settings, getCommissionForPlatform } = useDriverSettings();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [doc, setDoc] = useState<ParsedCsvDocument | null>(null);
  const [existingRides, setExistingRides] = useState<ExistingRideFingerprintSource[]>([]);
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    date: null,
    amount: null,
    commission: null,
    distance: null,
    duration: null,
    depart: null,
    arrivee: null,
    platform: null,
    rowType: null,
  });
  const [platform, setPlatform] = useState<CsvPlatform>('Uber');
  const [customPlatform, setCustomPlatform] = useState('');
  const [amountMode, setAmountMode] = useState<CsvAmountMode>('net_chauffeur');
  const [showMapping, setShowMapping] = useState(false);
  const [selectionOverrides, setSelectionOverrides] = useState<Record<number, boolean>>({});
  const [importResult, setImportResult] = useState<{
    imported: number;
    duplicatesSkipped: number;
    errors: number;
  } | null>(null);

  const effectiveDefaultPlatform =
    platform === 'Autre' ? customPlatform.trim() || 'Autre' : platform;

  const mappedRides = useMemo(() => {
    if (!doc) return [];
    const base = buildMappedCsvRides({
      doc,
      mapping,
      defaultPlatform: effectiveDefaultPlatform,
      amountMode,
      existingRides,
      getDefaultCommissionPct: getCommissionForPlatform,
    });
    return base.map((r) => {
      if (r.error) return { ...r, selected: false };
      if (r.rowIndex in selectionOverrides) {
        return { ...r, selected: selectionOverrides[r.rowIndex] };
      }
      return r;
    });
  }, [
    doc,
    mapping,
    effectiveDefaultPlatform,
    amountMode,
    existingRides,
    getCommissionForPlatform,
    selectionOverrides,
  ]);

  const selectedRides = mappedRides.filter((r) => r.selected && !r.error);
  const duplicateCount = mappedRides.filter((r) => r.isDuplicate).length;
  const invalidCount = mappedRides.filter((r) => Boolean(r.error) && !r.isSkippedSummary).length;
  const selectedTotalEuro = selectedRides.reduce((acc, r) => acc + r.caBrut, 0);
  const selectedTotalKm = selectedRides.reduce((acc, r) => acc + r.kilometres, 0);

  const handleFileSelected = async (file: File) => {
    if (!user) return;
    setParsing(true);
    setError(null);
    try {
      const [parsed, existingRes] = await Promise.all([
        readCsvFile(file),
        supabase
          .from('courses')
          .select('date_course, plateforme, ca_brut, kilometres')
          .eq('user_id', user.id)
          .order('date_course', { ascending: false })
          .limit(1000),
      ]);

      setDoc(parsed);
      setExistingRides((existingRes.data || []) as ExistingRideFingerprintSource[]);
      setPlatform(parsed.detectedPlatform);
      setMapping(parsed.suggestedMapping);
      setSelectionOverrides({});
      setShowMapping(
        parsed.suggestedMapping.date === null || parsed.suggestedMapping.amount === null
      );
      setStep('preview');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de lire ce fichier CSV. Vérifiez le format.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleDownloadSample = () => {
    const content = '\uFEFF' + buildSampleCsvContent();
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modele-releve-vtc.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleToggleRow = (rowIndex: number, nextChecked: boolean) => {
    setSelectionOverrides((prev) => ({ ...prev, [rowIndex]: nextChecked }));
  };

  const handleSelectAllValid = (includeDuplicates: boolean) => {
    const next: Record<number, boolean> = {};
    for (const r of mappedRides) {
      if (r.error) continue;
      next[r.rowIndex] = includeDuplicates ? true : !r.isDuplicate;
    }
    setSelectionOverrides(next);
  };

  const handleImport = async () => {
    if (!user || selectedRides.length === 0) return;
    setImporting(true);
    setError(null);

    let imported = 0;
    let errors = 0;
    const chunkSize = 25;

    try {
      for (let i = 0; i < selectedRides.length; i += chunkSize) {
        const chunk = selectedRides.slice(i, i + chunkSize);
        const payload = chunk.map((r) => ({
          user_id: user.id,
          plateforme: r.plateforme,
          ca_brut: r.caBrut,
          kilometres: r.kilometres,
          heures: r.heures,
          adresse_depart: r.adresseDepart,
          adresse_arrivee: r.adresseArrivee,
          prix_carburant: settings.prixCarburant || null,
          consommation: settings.consommation || null,
          date_course: r.dateCourse,
        }));

        const { data, error: insertError } = await supabase
          .from('courses')
          .insert(payload)
          .select('id');

        if (insertError) {
          errors += chunk.length;
          continue;
        }

        const insertedRows = (data || []) as Array<{ id: string }>;
        imported += insertedRows.length;
        insertedRows.forEach((row, idx) => {
          const sourceRide = chunk[idx];
          if (row?.id && sourceRide?.commissionPct != null && Number.isFinite(sourceRide.commissionPct)) {
            saveStoredPlatformCommission(user.id, String(row.id), sourceRide.commissionPct);
          }
        });
      }

      if (imported > 0) {
        window.dispatchEvent(new CustomEvent(COURSE_VALIDATED_EVENT));
        onImported();
      }

      setImportResult({
        imported,
        duplicatesSkipped: mappedRides.filter((r) => r.isDuplicate && !r.selected).length,
        errors,
      });
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec lors de l'import des courses.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Import CSV relevés Uber Bolt Heetch"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D172B] p-5 sm:p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Import CSV Uber / Bolt / Heetch
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Importez vos relevés en masse avec détection auto des colonnes et des doublons.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {step === 'upload' && (
          <div className="space-y-4">
            <button
              type="button"
              disabled={parsing}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFileSelected(file);
              }}
              className="w-full flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-cyan-500/40 bg-cyan-500/5 px-6 py-10 text-center hover:border-cyan-400 hover:bg-cyan-500/10 transition-colors disabled:opacity-60"
            >
              {parsing ? (
                <Loader2 className="h-8 w-8 animate-spin text-cyan-500" />
              ) : (
                <Upload className="h-8 w-8 text-cyan-500" />
              )}
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {parsing
                    ? 'Analyse du relevé en cours...'
                    : 'Cliquez ou déposez votre fichier CSV ici'}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Formats .csv (virgule, point-virgule ou tabulation · max 5 Mo · {CSV_MAX_RIDES} courses par import)
                </p>
              </div>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileSelected(file);
                e.target.value = '';
              }}
            />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5">
              <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Lecture <strong>100 % locale</strong> dans votre navigateur : le fichier CSV n’est jamais envoyé ni stocké sur un serveur.
                </span>
              </div>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Modèle CSV</span>
              </button>
            </div>
          </div>
        )}

        {step === 'preview' && doc && (
          <div className="space-y-4">
            {/* Controls row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Plateforme par défaut
                </label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as CsvPlatform)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="Uber">Uber</option>
                  <option value="Bolt">Bolt</option>
                  <option value="Heetch">Heetch</option>
                  <option value="Autre">Autre</option>
                </select>
                {platform === 'Autre' && (
                  <input
                    type="text"
                    placeholder="Nom plateforme"
                    value={customPlatform}
                    onChange={(e) => setCustomPlatform(e.target.value)}
                    className="mt-1.5 w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                  />
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Colonne montant =
                </label>
                <select
                  value={amountMode}
                  onChange={(e) => setAmountMode(e.target.value as CsvAmountMode)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="net_chauffeur">Gains nets chauffeur</option>
                  <option value="brut_client">Prix brut client (− commission)</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setShowMapping((s) => !s)}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span>Ajuster les colonnes</span>
                  {showMapping ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Collapsible column mapping */}
            {showMapping && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {MAPPING_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {field.label}
                      {field.required && <span className="text-rose-500"> *</span>}
                    </label>
                    <select
                      value={mapping[field.key] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? null : Number(e.target.value);
                        setMapping((prev) => ({ ...prev, [field.key]: val }));
                        setSelectionOverrides({});
                      }}
                      className="w-full min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D172B] px-2 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="">— Non mappé —</option>
                      {doc.headers.map((h, idx) => (
                        <option key={`${idx}-${h}`} value={idx}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}

            {/* KPI Summary strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <p className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                  À importer
                </p>
                <p className="mt-0.5 font-mono-nums text-lg font-bold text-emerald-700 dark:text-emerald-400">
                  {selectedRides.length}
                </p>
              </div>
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <p className="text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                  Doublons
                </p>
                <p className="mt-0.5 font-mono-nums text-lg font-bold text-amber-700 dark:text-amber-400">
                  {duplicateCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3">
                <p className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                  Total net
                </p>
                <p className="mt-0.5 font-mono-nums text-lg font-bold text-slate-900 dark:text-white">
                  {formatEuro(selectedTotalEuro)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3">
                <p className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                  Total km
                </p>
                <p className="mt-0.5 font-mono-nums text-lg font-bold text-slate-900 dark:text-white">
                  {formatNumber(selectedTotalKm, 1)} km
                </p>
              </div>
            </div>

            {doc.rows.length > CSV_MAX_RIDES && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Ce fichier contient {doc.rows.length} lignes : seules les {CSV_MAX_RIDES} premières sont analysées par import.
              </p>
            )}

            {/* Quick select actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                Fichier : <strong className="text-slate-700 dark:text-slate-200">{doc.fileName}</strong>
                {invalidCount > 0 ? ` · ${invalidCount} invalide(s)` : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectAllValid(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Sans doublons
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAllValid(true)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Tout cocher
                </button>
              </div>
            </div>

            {/* Preview table */}
            <div className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="p-2.5 w-8" />
                    <th className="p-2.5">Date</th>
                    <th className="p-2.5">Plateforme</th>
                    <th className="p-2.5">Trajet / Statut</th>
                    <th className="p-2.5 text-right">Km</th>
                    <th className="p-2.5 text-right">Min</th>
                    <th className="p-2.5 text-right">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {mappedRides.map((r) => (
                    <tr
                      key={r.rowIndex}
                      className={
                        r.error
                          ? 'opacity-50 bg-slate-50/50 dark:bg-slate-900/30'
                          : r.isDuplicate
                            ? 'bg-amber-500/5'
                            : ''
                      }
                    >
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          disabled={Boolean(r.error)}
                          checked={r.selected}
                          onChange={(e) => handleToggleRow(r.rowIndex, e.target.checked)}
                          className="h-4 w-4 rounded accent-emerald-500"
                        />
                      </td>
                      <td className="p-2.5 font-mono-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                        {formatDateFr(r.dateCourse)}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {r.plateforme}
                      </td>
                      <td className="p-2.5 max-w-[200px]">
                        <div className="truncate text-slate-600 dark:text-slate-300">
                          {r.rawSummary}
                        </div>
                        {r.error ? (
                          <span className="text-[10px] font-medium text-rose-500">{r.error}</span>
                        ) : r.isDuplicate ? (
                          <span className="text-[10px] font-semibold text-amber-500">
                            Doublon détecté
                          </span>
                        ) : null}
                      </td>
                      <td className="p-2.5 text-right font-mono-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {r.kilometres > 0 ? formatNumber(r.kilometres, 1) : '—'}
                      </td>
                      <td className="p-2.5 text-right font-mono-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {r.heures > 0 ? formatNumber(r.heures, 0) : '—'}
                      </td>
                      <td className="p-2.5 text-right font-mono-nums font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        {r.caBrut > 0 ? formatEuro(r.caBrut) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer actions */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setStep('upload');
                  setDoc(null);
                  setError(null);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Changer de fichier
              </button>

              <button
                type="button"
                disabled={importing || selectedRides.length === 0}
                onClick={() => void handleImport()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 disabled:opacity-50"
              >
                {importing && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {importing
                    ? 'Import en cours...'
                    : `Importer ${selectedRides.length} course${selectedRides.length > 1 ? 's' : ''}`}
                </span>
              </button>
            </div>
          </div>
        )}

        {step === 'done' && importResult && (
          <div className="py-6 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {importResult.imported} course{importResult.imported > 1 ? 's' : ''} importée
                {importResult.imported > 1 ? 's' : ''}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {importResult.duplicatesSkipped > 0
                  ? `${importResult.duplicatesSkipped} doublon(s) ignoré(s). `
                  : ''}
                {importResult.errors > 0
                  ? `${importResult.errors} ligne(s) en erreur. `
                  : ''}
                Votre historique et vos finances sont mis à jour.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl bg-emerald-500 px-6 text-sm font-bold text-slate-950 hover:bg-emerald-400"
            >
              Terminer
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
