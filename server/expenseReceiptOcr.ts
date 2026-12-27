import { GoogleGenAI } from '@google/genai';

export interface ExpenseReceiptOcrResult {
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
  maintenanceCategory:
    | 'revision'
    | 'pneus'
    | 'freins'
    | 'reparation'
    | 'controle_technique'
    | 'assurance'
    | 'carte_pro'
    | 'nettoyage'
    | 'autre';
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

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const VALID_DOC_TYPES = new Set<ExpenseReceiptOcrResult['docType']>([
  'garage',
  'peage',
  'parking',
  'lavage',
  'assurance',
  'controle_technique',
  'administratif',
  'autre',
]);

const VALID_MAINT_CATEGORIES = new Set<ExpenseReceiptOcrResult['maintenanceCategory']>([
  'revision',
  'pneus',
  'freins',
  'reparation',
  'controle_technique',
  'assurance',
  'carte_pro',
  'nettoyage',
  'autre',
]);

const MAX_BASE64_LENGTH = 9 * 1024 * 1024;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toPositiveNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/\s+/g, '').replace(',', '.').replace(/[^0-9.]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function toNonNegativeNumber(val: unknown): number | null {
  if (val === 0 || val === '0') return 0;
  return toPositiveNumber(val);
}

function toNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeDateYmd(val: unknown): string | null {
  const s = toNonEmptyString(val);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const frMatch = s.match(/^(\d{2})[/.-](\d{2})[/.-](\d{2,4})$/);
  if (frMatch) {
    const day = frMatch[1];
    const month = frMatch[2];
    const rawYear = frMatch[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    return `${year}-${month}-${day}`;
  }
  return null;
}

function snapFrenchTvaRate(rate: number): number {
  const standard = [0, 5.5, 10, 20];
  let best = rate;
  let bestDiff = Infinity;
  for (const s of standard) {
    const diff = Math.abs(rate - s);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return bestDiff <= 0.6 ? best : Math.round(rate * 10) / 10;
}

function normalizeExpenseOutput(parsed: Record<string, unknown>): ExpenseReceiptOcrResult {
  const isReceipt = parsed.isReceipt !== false;

  const rawDocType = toNonEmptyString(parsed.docType)?.toLowerCase() as
    | ExpenseReceiptOcrResult['docType']
    | undefined;
  const docType: ExpenseReceiptOcrResult['docType'] =
    rawDocType && VALID_DOC_TYPES.has(rawDocType) ? rawDocType : 'autre';

  const rawMaintCat = toNonEmptyString(parsed.maintenanceCategory)?.toLowerCase() as
    | ExpenseReceiptOcrResult['maintenanceCategory']
    | undefined;
  let maintenanceCategory: ExpenseReceiptOcrResult['maintenanceCategory'] =
    rawMaintCat && VALID_MAINT_CATEGORIES.has(rawMaintCat) ? rawMaintCat : 'autre';

  if (maintenanceCategory === 'autre') {
    if (docType === 'lavage') maintenanceCategory = 'nettoyage';
    else if (docType === 'assurance') maintenanceCategory = 'assurance';
    else if (docType === 'controle_technique') maintenanceCategory = 'controle_technique';
    else if (docType === 'administratif') maintenanceCategory = 'carte_pro';
    else if (docType === 'garage') maintenanceCategory = 'reparation';
  }

  let montantTtc = toPositiveNumber(parsed.montantTtc);
  let montantHt = toPositiveNumber(parsed.montantHt);
  let montantTva = toNonNegativeNumber(parsed.montantTva);
  let tvaPct = toNonNegativeNumber(parsed.tvaPct);
  const rawKm = toPositiveNumber(parsed.km);
  const km = rawKm !== null && rawKm >= 10 && rawKm <= 1500000 ? Math.round(rawKm) : null;

  if (montantTtc !== null) montantTtc = round2(montantTtc);
  if (montantHt !== null) montantHt = round2(montantHt);
  if (montantTva !== null) montantTva = round2(montantTva);

  // Derive VAT rate strictly from printed HT/TVA if available
  if (tvaPct === null && montantHt !== null && montantTva !== null && montantHt > 0) {
    tvaPct = snapFrenchTvaRate((montantTva / montantHt) * 100);
  } else if (tvaPct !== null) {
    tvaPct = snapFrenchTvaRate(tvaPct);
  }

  // Insurance and some administrative taxes typically carry 0% recoverable VAT in France
  if (tvaPct === null && docType === 'assurance') {
    tvaPct = 0;
  } else if (tvaPct === null && montantTtc !== null) {
    tvaPct = 20;
  }

  if (montantTtc !== null && montantHt === null && tvaPct !== null) {
    montantHt = round2(montantTtc / (1 + tvaPct / 100));
  }
  if (montantTtc === null && montantHt !== null && tvaPct !== null) {
    montantTtc = round2(montantHt * (1 + tvaPct / 100));
  }
  if (montantTva === null && montantTtc !== null && montantHt !== null) {
    montantTva = round2(Math.max(0, montantTtc - montantHt));
  }
  if (montantHt === null && montantTtc !== null && montantTva !== null) {
    montantHt = round2(Math.max(0, montantTtc - montantTva));
  }

  const fournisseur = toNonEmptyString(parsed.fournisseur)?.slice(0, 60) ?? null;
  const labelRaw = toNonEmptyString(parsed.label)?.slice(0, 80) ?? null;
  const defaultLabels: Record<ExpenseReceiptOcrResult['docType'], string> = {
    garage: 'Intervention garage',
    peage: 'Péage autoroute',
    parking: 'Parking',
    lavage: 'Lavage véhicule',
    assurance: 'Assurance VTC / RC Pro',
    controle_technique: 'Contrôle technique',
    administratif: 'Frais administratifs',
    autre: 'Dépense professionnelle',
  };
  const label = labelRaw || (fournisseur ? `${defaultLabels[docType]} — ${fournisseur}` : defaultLabels[docType]);

  const suggestedTarget: 'fixe' | 'ponctuelle' =
    parsed.suggestedTarget === 'fixe' || docType === 'assurance' ? 'fixe' : 'ponctuelle';

  return {
    isReceipt,
    docType,
    maintenanceCategory,
    label,
    fournisseur,
    date: normalizeDateYmd(parsed.date),
    km,
    montantHt,
    tvaPct,
    montantTva,
    montantTtc,
    numeroFacture: toNonEmptyString(parsed.numeroFacture)?.slice(0, 40) ?? null,
    suggestedTarget,
  };
}

export async function scanExpenseReceiptWithGemini(payload: {
  imageBase64?: unknown;
  mimeType?: unknown;
  hint?: unknown;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      status: 500,
      body: {
        error:
          "Clé API d'analyse non configurée côté serveur. Vérifiez la variable GEMINI_API_KEY dans les paramètres.",
      },
    };
  }

  if (typeof payload.imageBase64 !== 'string' || payload.imageBase64.trim().length < 32) {
    return {
      status: 400,
      body: { error: 'Image du justificatif manquante ou invalide.' },
    };
  }

  let cleanBase64 = payload.imageBase64.trim();
  let detectedMime =
    typeof payload.mimeType === 'string' ? payload.mimeType.trim().toLowerCase() : '';

  const dataUrlMatch = cleanBase64.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    if (!detectedMime) detectedMime = dataUrlMatch[1].trim().toLowerCase();
    cleanBase64 = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    cleanBase64 = cleanBase64.replace(/\s+/g, '');
  }

  if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    return {
      status: 400,
      body: { error: 'Format image non supporté. Utilisez JPG, PNG, WebP ou HEIC.' },
    };
  }

  if (cleanBase64.length > MAX_BASE64_LENGTH) {
    return {
      status: 413,
      body: { error: 'Image trop volumineuse (max 6 Mo). Recadrez la facture ou le ticket.' },
    };
  }

  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      status: 400,
      body: { error: 'Données image encodées invalides.' },
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const hintText =
    payload.hint === 'entretien'
      ? "Contexte : il s'agit probablement d'une facture garage, réparation, pneus, freins, contrôle technique ou lavage VTC."
      : "Contexte : il s'agit d'un justificatif de dépense VTC (facture garage, ticket de péage, ticket de parking, lavage, assurance, téléphone, etc.).";

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        "Tu es un expert en lecture de factures et tickets professionnels français pour chauffeurs VTC (factures garage/mécanique, pneus, freins, révisions, contrôle technique, tickets de péage autoroute, tickets de parking, lavage auto, assurance RC Pro, frais divers). Extrais uniquement les valeurs imprimées visibles sans jamais inventer de donnée illisible. Utilise le point décimal pour les montants (ex: 149.90) et YYYY-MM-DD pour la date. Pour docType, choisis parmi : garage, peage, parking, lavage, assurance, controle_technique, administratif, autre. Pour maintenanceCategory, choisis parmi : revision, pneus, freins, reparation, controle_technique, assurance, carte_pro, nettoyage, autre. Pour suggestedTarget, indique 'fixe' uniquement pour une mensualité récurrente (assurance mensuelle, forfait téléphone, abonnement), sinon 'ponctuelle'.",
      input: [
        {
          type: 'image',
          mime_type: detectedMime,
          data: cleanBase64,
        },
        {
          type: 'text',
          text: `${hintText} Extrais : isReceipt, docType, maintenanceCategory, label (court intitulé lisible en français), fournisseur (nom du garage / Vinci / Indigo / Sanef / etc.), date (YYYY-MM-DD), km (kilométrage véhicule si imprimé sur la facture garage), montantHt, tvaPct (taux en %, 0 si assurance/exonéré), montantTva, montantTtc, numeroFacture, suggestedTarget.`,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            isReceipt: {
              type: 'boolean',
              description: "True si l'image est un ticket, reçu ou une facture.",
            },
            docType: {
              type: 'string',
              description:
                'Type de document : garage, peage, parking, lavage, assurance, controle_technique, administratif ou autre.',
            },
            maintenanceCategory: {
              type: 'string',
              description:
                'Catégorie entretien : revision, pneus, freins, reparation, controle_technique, assurance, carte_pro, nettoyage ou autre.',
            },
            label: {
              type: 'string',
              description: 'Intitulé court et clair (ex: Vidange + filtres, Péage A6, Parking Orly).',
            },
            fournisseur: {
              type: 'string',
              description: 'Nom du garage, opérateur autoroute, parking ou fournisseur.',
            },
            date: {
              type: 'string',
              description: 'Date au format YYYY-MM-DD si lisible.',
            },
            km: {
              type: 'number',
              description: 'Kilométrage véhicule imprimé sur la facture si présent.',
            },
            montantHt: {
              type: 'number',
              description: 'Total HT en euros si présent.',
            },
            tvaPct: {
              type: 'number',
              description: 'Taux de TVA en pourcentage (ex: 20, 10, 5.5, 0).',
            },
            montantTva: {
              type: 'number',
              description: 'Montant total TVA en euros si présent.',
            },
            montantTtc: {
              type: 'number',
              description: 'Total TTC payé en euros.',
            },
            numeroFacture: {
              type: 'string',
              description: 'Numéro de facture ou ticket si présent.',
            },
            suggestedTarget: {
              type: 'string',
              description: "'fixe' pour un abonnement/mensualité récurrente, sinon 'ponctuelle'.",
            },
          },
          required: ['isReceipt'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return {
        status: 502,
        body: {
          error:
            "Le moteur d'analyse n'a renvoyé aucune donnée lisible. Réessayez avec une photo plus nette.",
        },
      };
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        status: 502,
        body: { error: 'Réponse OCR illisible. Réessayez avec une photo plus nette.' },
      };
    }

    return {
      status: 200,
      body: { receipt: normalizeExpenseOutput(parsed) },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const statusMatch = message.match(/\b(400|403|404|429|500|503)\b/);
    const code = statusMatch ? Number(statusMatch[1]) : 502;

    if (code === 429) {
      return {
        status: 429,
        body: {
          error:
            'Quota temporairement atteint pour le scan IA. Patientez quelques instants ou saisissez la facture manuellement.',
        },
      };
    }
    if (code === 403 || message.includes('API_KEY_INVALID')) {
      return {
        status: 500,
        body: {
          error:
            'Clé API invalide ou refusée côté serveur. Vérifiez la configuration dans Settings > Secrets.',
        },
      };
    }
    return {
      status: 502,
      body: {
        error: `Échec de l'analyse du justificatif : ${message.slice(0, 180)}`,
      },
    };
  }
}
