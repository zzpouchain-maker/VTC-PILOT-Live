import { GoogleGenAI } from '@google/genai';

export interface FuelReceiptOcrResult {
  isFuelReceipt: boolean;
  date: string | null;
  station: string | null;
  carburant: string | null;
  litres: number | null;
  prixLitre: number | null;
  montantHt: number | null;
  tvaPct: number | null;
  montantTva: number | null;
  montantTtc: number | null;
  numeroTicket: string | null;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const MAX_BASE64_LENGTH = 9 * 1024 * 1024; // ~6.7 MB decoded image max

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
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

function normalizeFuelLabel(raw: string | null): string | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes('GAZOLE') || upper.includes('GASOIL') || upper.includes('DIESEL') || upper.includes('EXCELLIUM') && upper.includes('D')) {
    return 'Gazole';
  }
  if (upper.includes('E85') || upper.includes('ETHANOL') || upper.includes('BIOETHANOL')) {
    return 'E85';
  }
  if (upper.includes('SP98') || upper.includes('98')) {
    return 'SP98';
  }
  if (upper.includes('E10') || upper.includes('95-E10')) {
    return 'SP95-E10';
  }
  if (upper.includes('SP95') || upper.includes('95')) {
    return 'SP95';
  }
  if (upper.includes('GPL') || upper.includes('LPG')) {
    return 'GPL';
  }
  if (upper.includes('ADBLUE')) {
    return 'AdBlue';
  }
  if (upper === 'B7' || upper.includes('B7')) {
    return 'Gazole';
  }
  return raw.slice(0, 40);
}

function normalizeOcrOutput(parsed: Record<string, unknown>): FuelReceiptOcrResult {
  const isFuelReceipt = parsed.isFuelReceipt !== false;
  let litres = toPositiveNumber(parsed.litres);
  let prixLitre = toPositiveNumber(parsed.prixLitre);
  let montantTtc = toPositiveNumber(parsed.montantTtc);
  let montantHt = toPositiveNumber(parsed.montantHt);
  let montantTva = toPositiveNumber(parsed.montantTva);
  let tvaPct = toPositiveNumber(parsed.tvaPct);

  // Sanity rounding
  if (litres !== null) litres = round2(litres);
  if (prixLitre !== null) prixLitre = round3(prixLitre);
  if (montantTtc !== null) montantTtc = round2(montantTtc);
  if (montantHt !== null) montantHt = round2(montantHt);
  if (montantTva !== null) montantTva = round2(montantTva);

  // Derive missing obvious values strictly from printed receipt numbers
  if (montantTtc === null && litres !== null && prixLitre !== null) {
    montantTtc = round2(litres * prixLitre);
  }
  if (prixLitre === null && montantTtc !== null && litres !== null && litres > 0) {
    prixLitre = round3(montantTtc / litres);
  }
  if (litres === null && montantTtc !== null && prixLitre !== null && prixLitre > 0) {
    litres = round2(montantTtc / prixLitre);
  }

  if (tvaPct === null && montantHt !== null && montantTva !== null && montantHt > 0) {
    tvaPct = round2((montantTva / montantHt) * 100);
  }
  if (tvaPct === null && montantTtc !== null) {
    // Standard French fuel VAT rate is 20%
    tvaPct = 20;
  }
  if (montantTtc !== null && montantHt === null && tvaPct !== null && tvaPct >= 0) {
    montantHt = round2(montantTtc / (1 + tvaPct / 100));
  }
  if (montantTtc === null && montantHt !== null && tvaPct !== null && tvaPct >= 0) {
    montantTtc = round2(montantHt * (1 + tvaPct / 100));
  }
  if (montantTva === null && montantTtc !== null && montantHt !== null) {
    montantTva = round2(Math.max(0, montantTtc - montantHt));
  }
  if (montantHt === null && montantTtc !== null && montantTva !== null) {
    montantHt = round2(Math.max(0, montantTtc - montantTva));
  }

  return {
    isFuelReceipt,
    date: normalizeDateYmd(parsed.date),
    station: toNonEmptyString(parsed.station)?.slice(0, 60) ?? null,
    carburant: normalizeFuelLabel(toNonEmptyString(parsed.carburant)),
    litres,
    prixLitre,
    montantHt,
    tvaPct: tvaPct !== null ? Math.round(tvaPct * 10) / 10 : null,
    montantTva,
    montantTtc,
    numeroTicket: toNonEmptyString(parsed.numeroTicket)?.slice(0, 40) ?? null,
  };
}

export async function verifySupabaseBearerToken(authHeader: string | undefined): Promise<{
  ok: boolean;
  status: number;
  error?: string;
}> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Authentification requise pour scanner un ticket carburant.',
    };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (token.length < 20) {
    return {
      ok: false,
      status: 401,
      error: 'Session invalide. Reconnectez-vous puis réessayez.',
    };
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: true, status: 200 };
  }

  try {
    const cleanOrigin = new URL(supabaseUrl).origin;
    const checkRes = await fetch(`${cleanOrigin}/auth/v1/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!checkRes.ok) {
      return {
        ok: false,
        status: 401,
        error: 'Session expirée ou non autorisée. Reconnectez-vous puis réessayez.',
      };
    }
    return { ok: true, status: 200 };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Impossible de vérifier votre session pour le moment. Réessayez.',
    };
  }
}

export interface ServerOcrQuotaPayload {
  allowed: boolean;
  unlimited: boolean;
  feature: 'ocr_bulle' | 'ocr_justificatifs';
  date?: string;
  used: number;
  limit: number;
  remaining: number;
}

export async function checkAndConsumeServerOcrQuota(
  authHeader: string | undefined,
  feature: 'ocr_bulle' | 'ocr_justificatifs'
): Promise<{
  ok: boolean;
  status: number;
  error?: string;
  quota?: ServerOcrQuotaPayload;
  skipped?: boolean;
}> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey || !authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: true, status: 200, skipped: true };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (token.length < 20) {
    return { ok: false, status: 401, error: 'Session invalide. Reconnectez-vous.' };
  }

  try {
    const cleanOrigin = new URL(supabaseUrl).origin;
    const rpcRes = await fetch(`${cleanOrigin}/rest/v1/rpc/check_and_consume_ocr_quota`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      body: JSON.stringify({ p_feature: feature }),
      signal: AbortSignal.timeout(5000),
    });

    // If the SQL migration has not yet been executed in Supabase, skip gracefully
    if (rpcRes.status === 404) {
      return { ok: true, status: 200, skipped: true };
    }

    const rawText = await rpcRes.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return { ok: true, status: 200, skipped: true };
    }

    if (!rpcRes.ok) {
      const code = String(parsed.code || '');
      // PostgREST PGRST202 = RPC function not created yet
      if (code === 'PGRST202') {
        return { ok: true, status: 200, skipped: true };
      }
      if (rpcRes.status === 401 || rpcRes.status === 403 || code === '28000') {
        return {
          ok: false,
          status: 401,
          error: 'Session expirée ou non autorisée. Reconnectez-vous puis réessayez.',
        };
      }
      return {
        ok: false,
        status: 503,
        error: 'Impossible de vérifier votre quota OCR pour le moment. Réessayez.',
      };
    }

    const quota: ServerOcrQuotaPayload = {
      allowed: Boolean(parsed.allowed),
      unlimited: Boolean(parsed.unlimited),
      feature,
      date: typeof parsed.date === 'string' ? parsed.date : undefined,
      used: Number(parsed.used ?? 0),
      limit: Number(parsed.limit ?? (feature === 'ocr_justificatifs' ? 3 : 5)),
      remaining: Number(parsed.remaining ?? 0),
    };

    if (!quota.allowed) {
      const requiredTierLabel = feature === 'ocr_justificatifs' ? 'PREMIUM' : 'PRO';
      return {
        ok: false,
        status: 429,
        quota,
        error: `Quota quotidien OCR atteint (${quota.used}/${quota.limit} aujourd’hui). Revenez demain ou passez en ${requiredTierLabel} pour scanner en illimité.`,
      };
    }

    return { ok: true, status: 200, quota };
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Vérification du quota OCR indisponible temporairement. Réessayez.',
    };
  }
}

export async function scanFuelReceiptWithGemini(payload: {
  imageBase64?: unknown;
  mimeType?: unknown;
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
      body: { error: 'Image du ticket manquante ou invalide.' },
    };
  }

  let cleanBase64 = payload.imageBase64.trim();
  let detectedMime = typeof payload.mimeType === 'string' ? payload.mimeType.trim().toLowerCase() : '';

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
      body: { error: 'Image trop volumineuse (max 6 Mo). Rapprochez ou recadrez le ticket.' },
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

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        "Tu es un expert en lecture de tickets de caisse et factures de stations-service françaises. Analyse fidèlement l'image et extrais uniquement les valeurs imprimées visibles. Ne devine jamais de kilométrage ni de donnée absente : laisse le champ omis si illisible. Pour les nombres, utilise le point décimal (ex: 45.23, 1.789). Pour la date, utilise le format YYYY-MM-DD. En France, le carburant est généralement soumis à une TVA de 20 % (repère HT, TVA et TTC sur le ticket).",
      input: [
        {
          type: 'image',
          mime_type: detectedMime,
          data: cleanBase64,
        },
        {
          type: 'text',
          text: "Extrais toutes les informations de ce ticket carburant : station/enseigne, date, type de carburant, quantité en litres, prix unitaire au litre, montant HT, taux de TVA en %, montant de la TVA, montant TTC, et numéro de ticket si présent. Indique isFuelReceipt=false si l'image n'est pas un ticket ou une facture carburant.",
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            isFuelReceipt: {
              type: 'boolean',
              description: "True si l'image est un ticket ou une facture carburant.",
            },
            date: {
              type: 'string',
              description: 'Date du plein au format YYYY-MM-DD si lisible.',
            },
            station: {
              type: 'string',
              description: 'Nom ou enseigne de la station (TotalEnergies, Leclerc, Shell, etc.).',
            },
            carburant: {
              type: 'string',
              description: 'Type de carburant (Gazole, SP95-E10, SP98, E85, GPL, etc.).',
            },
            litres: {
              type: 'number',
              description: 'Quantité distribuée en litres.',
            },
            prixLitre: {
              type: 'number',
              description: 'Prix unitaire TTC par litre en euros.',
            },
            montantHt: {
              type: 'number',
              description: 'Montant total HT en euros.',
            },
            tvaPct: {
              type: 'number',
              description: 'Taux de TVA en pourcentage (ex: 20).',
            },
            montantTva: {
              type: 'number',
              description: 'Montant total de TVA en euros.',
            },
            montantTtc: {
              type: 'number',
              description: 'Montant total TTC payé en euros.',
            },
            numeroTicket: {
              type: 'string',
              description: 'Numéro de ticket ou facture si imprimé.',
            },
          },
          required: ['isFuelReceipt'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return {
        status: 502,
        body: { error: "Le moteur d'analyse n'a renvoyé aucune donnée lisible. Réessayez avec une photo plus nette." },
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

    const receipt = normalizeOcrOutput(parsed);
    return {
      status: 200,
      body: { receipt },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const statusMatch = message.match(/\b(400|403|404|429|500|503)\b/);
    const code = statusMatch ? Number(statusMatch[1]) : 502;

    if (code === 429) {
      return {
        status: 429,
        body: {
          error: 'Quota temporairement atteint pour le scan IA. Patientez quelques instants ou saisissez le ticket manuellement.',
        },
      };
    }
    if (code === 403 || message.includes('API_KEY_INVALID')) {
      return {
        status: 500,
        body: {
          error: "Clé API invalide ou refusée côté serveur. Vérifiez la configuration dans Settings > Secrets.",
        },
      };
    }
    return {
      status: 502,
      body: {
        error: `Échec de l'analyse du ticket : ${message.slice(0, 180)}`,
      },
    };
  }
}
