import { compressReceiptImage } from './fuelLog';
import { supabase } from './supabase';
import { MaintenanceCategory } from '../types/vtc';

export interface ScannedExpenseReceipt {
  isReceipt: boolean;
  docType:
    | 'garage'
    | 'peage'
    | 'parking'
    | 'lavage'
    | 'assurance'
    | 'controle_technique'
    | 'administratif'
    | 'autre';
  maintenanceCategory: MaintenanceCategory;
  label: string | null;
  fournisseur: string | null;
  date: string | null;
  km: number | null;
  montantHt: number | null;
  tvaPct: number | null;
  montantTva: number | null;
  montantTtc: number | null;
  numeroFacture: string | null;
  suggestedTarget: 'fixe' | 'ponctuelle';
}

export const EXPENSE_DOC_TYPE_LABELS: Record<ScannedExpenseReceipt['docType'], string> = {
  garage: 'Facture garage',
  peage: 'Péage',
  parking: 'Parking',
  lavage: 'Lavage',
  assurance: 'Assurance',
  controle_technique: 'Contrôle technique',
  administratif: 'Administratif',
  autre: 'Justificatif',
};

export interface ServerQuotaInfo {
  allowed?: boolean;
  unlimited?: boolean;
  used?: number;
  limit?: number;
  remaining?: number;
}

export async function scanExpenseReceiptFile(
  file: File,
  hint: 'entretien' | 'finances'
): Promise<{ receipt: ScannedExpenseReceipt; previewUrl: string; quota?: ServerQuotaInfo }> {
  const { base64, mimeType, previewUrl } = await compressReceiptImage(file);

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Votre session a expiré. Reconnectez-vous pour scanner un justificatif.');
  }

  const response = await fetch('/api/scan-expense-receipt', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
      hint,
    }),
  });

  const rawText = await response.text();
  let payload: {
    receipt?: ScannedExpenseReceipt;
    error?: string;
    quota?: ServerQuotaInfo;
  } = {};
  try {
    payload = JSON.parse(rawText) as {
      receipt?: ScannedExpenseReceipt;
      error?: string;
      quota?: ServerQuotaInfo;
    };
  } catch {
    payload = { error: `Réponse invalide du serveur (${response.status}).` };
  }

  if (!response.ok || !payload.receipt) {
    const err = new Error(
      payload.error || `Impossible d'analyser ce justificatif (${response.status}).`
    ) as Error & { status?: number; quota?: ServerQuotaInfo };
    err.status = response.status;
    err.quota = payload.quota;
    throw err;
  }

  return { receipt: payload.receipt, previewUrl, quota: payload.quota };
}
