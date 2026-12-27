import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  ImagePlus,
  Loader2,
  Lock,
  Sparkles,
} from 'lucide-react';
import { useEntitlements } from '../hooks/useEntitlements';
import {
  EXPENSE_DOC_TYPE_LABELS,
  ScannedExpenseReceipt,
  scanExpenseReceiptFile,
} from '../lib/expenseOcr';

interface ReceiptScanStripProps {
  hint: 'entretien' | 'finances';
  onScanned: (receipt: ScannedExpenseReceipt, previewUrl: string) => void;
  title?: string;
  subtitle?: string;
}

export const ReceiptScanStrip: React.FC<ReceiptScanStripProps> = ({
  hint,
  onScanned,
  title = 'Scanner une facture, un péage ou un parking',
  subtitle = 'Pré-remplit automatiquement le libellé, la date, le HT, la TVA et le TTC.',
}) => {
  const {
    isFeatureUnlocked,
    getOcrQuotaStatus,
    consumeOcrQuota,
    syncOcrQuotaFromServer,
    openPaywall,
  } = useEntitlements();
  const scanUnlocked = isFeatureUnlocked('ocr_justificatifs');
  const ocrQuota = getOcrQuotaStatus('ocr_justificatifs');
  const canScanNow = scanUnlocked && !ocrQuota.exhausted;

  const cameraRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [scanning, setScanning] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scannedDocLabel, setScannedDocLabel] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanWarning, setScanWarning] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanError(null);
    setScanWarning(null);
    setScannedDocLabel(null);
    setScanning(true);

    try {
      if (getOcrQuotaStatus('ocr_justificatifs').exhausted) {
        openPaywall('ocr_justificatifs');
        return;
      }
      const { receipt, previewUrl: nextPreview, quota } = await scanExpenseReceiptFile(file, hint);
      if (quota && !quota.unlimited && typeof quota.used === 'number') {
        syncOcrQuotaFromServer('ocr_justificatifs', quota.used);
      } else {
        consumeOcrQuota('ocr_justificatifs');
      }
      setPreviewUrl(nextPreview);
      setScannedDocLabel(EXPENSE_DOC_TYPE_LABELS[receipt.docType] || 'Justificatif');

      if (receipt.isReceipt === false) {
        setScanWarning(
          'Cette image ne ressemble pas clairement à une facture ou un ticket. Vérifiez les champs avant de valider.'
        );
      } else if (!receipt.montantTtc && !receipt.montantHt) {
        setScanWarning(
          'Montant difficile à lire sur ce justificatif. Complétez les champs manquants.'
        );
      }

      onScanned(receipt, nextPreview);
    } catch (err) {
      const typedErr = err as Error & {
        status?: number;
        quota?: { unlimited?: boolean; used?: number };
      };
      if (
        typedErr?.quota &&
        !typedErr.quota.unlimited &&
        typeof typedErr.quota.used === 'number'
      ) {
        syncOcrQuotaFromServer('ocr_justificatifs', typedErr.quota.used);
      }
      if (typedErr?.status === 429) {
        openPaywall('ocr_justificatifs');
      }
      setScanError(
        err instanceof Error
          ? err.message
          : "Impossible d'analyser ce justificatif. Réessayez ou saisissez les informations manuellement."
      );
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/5 p-3 space-y-2.5">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Aperçu justificatif"
              className="h-10 w-10 rounded-lg object-cover border border-cyan-500/40 shrink-0"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">
              <Sparkles className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                {scanning ? 'Lecture OCR en cours...' : title}
              </p>
              {!scanUnlocked && !scanning && (
                <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                  <Lock className="h-2.5 w-2.5" />
                  PREMIUM
                </span>
              )}
              {scanUnlocked && !ocrQuota.unlimited && !scanning && (
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono-nums text-[9px] font-bold ${
                    ocrQuota.exhausted
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                  }`}
                >
                  {ocrQuota.remaining}/{ocrQuota.limit} scan{ocrQuota.limit > 1 ? 's' : ''} / jour
                </span>
              )}
              {scannedDocLabel && !scanning && (
                <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {scannedDocLabel}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {scanning
                ? 'Extraction du fournisseur, date, HT, TVA et TTC...'
                : subtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() =>
              canScanNow ? cameraRef.current?.click() : openPaywall('ocr_justificatifs')
            }
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-cyan-500 px-3 text-[11px] font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {scanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : !canScanNow ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
            Scanner
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() =>
              canScanNow ? fileRef.current?.click() : openPaywall('ocr_justificatifs')
            }
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-white dark:bg-[#0B1221] px-2.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {!canScanNow ? (
              <Lock className="h-3.5 w-3.5 text-amber-500" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" />
            )}
            Photo
          </button>
        </div>
      </div>

      {scanWarning && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{scanWarning}</span>
        </div>
      )}

      {scanError && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-2 text-[11px] font-medium text-red-700 dark:text-red-300">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{scanError}</span>
        </div>
      )}
    </div>
  );
};
