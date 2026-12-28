import { GoogleGenAI } from '@google/genai';

export interface RideOfferOcrResult {
  isRideOffer: boolean;
  plateforme: string;
  prixAnnonce: number | null;
  distanceApprocheKm: number | null;
  distanceCourseKm: number | null;
  distanceTotaleKm: number | null;
  tempsApprocheMin: number | null;
  tempsCourseMin: number | null;
  tempsTotalMin: number | null;
  euroKmPrevisionnel: number | null;
  euroHeurePrevisionnel: number | null;
  scoreApprochePct: number | null;
  adresseDepart: string | null;
  adresseArrivee: string | null;
  villeArrivee: string | null;
  cpArrivee: string | null;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const MAX_BASE64_LENGTH = 9 * 1024 * 1024;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function toNonNegativeNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return val;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/\s+/g, '').replace(',', '.').replace(/[^0-9.]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function toPositiveNumber(val: unknown): number | null {
  const num = toNonNegativeNumber(val);
  return num !== null && num > 0 ? num : null;
}

function toNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePlatform(raw: string | null): string {
  if (!raw) return 'Uber';
  const lower = raw.toLowerCase();
  if (lower.includes('uber')) return 'Uber';
  if (lower.includes('bolt')) return 'Bolt';
  if (lower.includes('heetch')) return 'Heetch';
  if (lower.includes('freenow') || lower.includes('free now')) return 'Freenow';
  if (lower.includes('allocab')) return 'Allocab';
  if (lower.includes('marcel')) return 'Marcel';
  return raw.slice(0, 32);
}

function estimateRideMinutesFromKm(km: number): number {
  if (km <= 4) return Math.max(4, Math.round((km / 20) * 60));
  if (km <= 12) return Math.max(10, Math.round((km / 26) * 60));
  if (km <= 25) return Math.max(22, Math.round((km / 42) * 60));
  return Math.max(32, Math.round((km / 62) * 60));
}

function normalizeRideOffer(parsed: Record<string, unknown>): RideOfferOcrResult {
  const prixAnnonce = toPositiveNumber(parsed.prixAnnonce);
  const distanceApprocheKm = toNonNegativeNumber(parsed.distanceApprocheKm);
  let distanceCourseKm = toPositiveNumber(parsed.distanceCourseKm);
  let distanceTotaleKm = toPositiveNumber(parsed.distanceTotaleKm);

  if (distanceTotaleKm === null && (distanceApprocheKm !== null || distanceCourseKm !== null)) {
    const sum = (distanceApprocheKm ?? 0) + (distanceCourseKm ?? 0);
    if (sum > 0) distanceTotaleKm = round2(sum);
  }
  if (distanceCourseKm === null && distanceTotaleKm !== null) {
    distanceCourseKm = round2(Math.max(0, distanceTotaleKm - (distanceApprocheKm ?? 0)));
  }

  let tempsApprocheMin = toNonNegativeNumber(parsed.tempsApprocheMin);
  let tempsCourseMin = toPositiveNumber(parsed.tempsCourseMin);
  let tempsTotalMin = toPositiveNumber(parsed.tempsTotalMin);

  if (tempsApprocheMin === null && distanceApprocheKm !== null && distanceApprocheKm > 0) {
    tempsApprocheMin = Math.max(2, Math.round((distanceApprocheKm / 22) * 60));
  }

  // Uber France cards often print only approach min (e.g. "à 5 min (1.2 km)") and "Course de 59.7 km" with no ride min.
  const totalLooksLikeApproachOnly =
    tempsTotalMin === null ||
    (tempsApprocheMin !== null && tempsTotalMin <= tempsApprocheMin + 1);

  if (distanceCourseKm !== null && distanceCourseKm > 1 && tempsCourseMin === null && totalLooksLikeApproachOnly) {
    tempsCourseMin = estimateRideMinutesFromKm(distanceCourseKm);
    tempsTotalMin = round1((tempsApprocheMin ?? 0) + tempsCourseMin);
  } else {
    if (tempsTotalMin === null && (tempsApprocheMin !== null || tempsCourseMin !== null)) {
      const sum = (tempsApprocheMin ?? 0) + (tempsCourseMin ?? 0);
      if (sum > 0) tempsTotalMin = round1(sum);
    }
    if (tempsCourseMin === null && tempsTotalMin !== null) {
      tempsCourseMin = round1(Math.max(0, tempsTotalMin - (tempsApprocheMin ?? 0)));
    }
    if (distanceCourseKm !== null && distanceCourseKm > 1 && (tempsCourseMin === null || tempsCourseMin <= 0)) {
      tempsCourseMin = estimateRideMinutesFromKm(distanceCourseKm);
      tempsTotalMin = round1((tempsApprocheMin ?? 0) + tempsCourseMin);
    }
  }

  const euroKmPrevisionnel =
    prixAnnonce !== null && distanceTotaleKm !== null && distanceTotaleKm > 0
      ? round2(prixAnnonce / distanceTotaleKm)
      : null;

  const euroHeurePrevisionnel =
    prixAnnonce !== null && tempsTotalMin !== null && tempsTotalMin > 0
      ? round2(prixAnnonce / (tempsTotalMin / 60))
      : null;

  const scoreApprochePct =
    distanceApprocheKm !== null && distanceTotaleKm !== null && distanceTotaleKm > 0
      ? round1((distanceApprocheKm / distanceTotaleKm) * 100)
      : tempsApprocheMin !== null && tempsTotalMin !== null && tempsTotalMin > 0
        ? round1((tempsApprocheMin / tempsTotalMin) * 100)
        : null;

  const hasUsefulNumbers =
    prixAnnonce !== null || distanceTotaleKm !== null || tempsTotalMin !== null;

  return {
    isRideOffer: parsed.isRideOffer !== false && hasUsefulNumbers,
    plateforme: normalizePlatform(toNonEmptyString(parsed.plateforme)),
    prixAnnonce: prixAnnonce !== null ? round2(prixAnnonce) : null,
    distanceApprocheKm: distanceApprocheKm !== null ? round2(distanceApprocheKm) : null,
    distanceCourseKm: distanceCourseKm !== null ? round2(distanceCourseKm) : null,
    distanceTotaleKm: distanceTotaleKm !== null ? round2(distanceTotaleKm) : null,
    tempsApprocheMin: tempsApprocheMin !== null ? round1(tempsApprocheMin) : null,
    tempsCourseMin: tempsCourseMin !== null ? round1(tempsCourseMin) : null,
    tempsTotalMin: tempsTotalMin !== null ? round1(tempsTotalMin) : null,
    euroKmPrevisionnel,
    euroHeurePrevisionnel,
    scoreApprochePct,
    adresseDepart: toNonEmptyString(parsed.adresseDepart)?.slice(0, 160) ?? null,
    adresseArrivee: toNonEmptyString(parsed.adresseArrivee)?.slice(0, 160) ?? null,
    villeArrivee: toNonEmptyString(parsed.villeArrivee)?.slice(0, 80) ?? null,
    cpArrivee: toNonEmptyString(parsed.cpArrivee)?.slice(0, 16) ?? null,
  };
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiKey = '';

function getAiClient(apiKey: string): GoogleGenAI {
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedAiKey = apiKey;
  }
  return cachedAiClient;
}

export async function scanRideOfferWithGemini(payload: {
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
      body: { error: 'Image de capture manquante ou invalide.' },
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
      body: { error: 'Image trop volumineuse (max 6 Mo).' },
    };
  }

  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      status: 400,
      body: { error: 'Données image encodées invalides.' },
    };
  }

  const ai = getAiClient(apiKey);

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      generation_config: {
        thinking_level: 'minimal',
      },
      system_instruction:
        "OCR VTC ultra-rapide (Uber Driver, Bolt, Heetch, Freenow, Allocab, Marcel, FR/EN). Extrais uniquement les valeurs visibles sur la carte de course : prix, approche (km et min), course (km et min), départ, arrivée. Convertis miles en km (1 mi = 1.609 km) et m en km (600 m = 0.6). Ne devine aucune valeur absente.",
      input: [
        {
          type: 'image',
          mime_type: detectedMime,
          data: cleanBase64,
        },
        {
          type: 'text',
          text: 'Extrais les données JSON de cette offre VTC.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            isRideOffer: {
              type: 'boolean',
              description: "True si l'image montre une offre / proposition de course VTC.",
            },
            plateforme: {
              type: 'string',
              description: 'Uber, Bolt, Heetch, Freenow, Allocab, Marcel ou VTC.',
            },
            prixAnnonce: {
              type: 'number',
              description: 'Montant ou prix affiché pour la course (nombre positif).',
            },
            distanceApprocheKm: {
              type: 'number',
              description: "Distance d'approche vers le client en km.",
            },
            distanceCourseKm: {
              type: 'number',
              description: 'Distance de la course avec client en km.',
            },
            distanceTotaleKm: {
              type: 'number',
              description: 'Distance totale en km (approche + course).',
            },
            tempsApprocheMin: {
              type: 'number',
              description: "Durée d'approche vers le client en minutes.",
            },
            tempsCourseMin: {
              type: 'number',
              description: 'Durée du trajet avec client en minutes.',
            },
            tempsTotalMin: {
              type: 'number',
              description: 'Durée totale en minutes (approche + course).',
            },
            adresseDepart: {
              type: 'string',
              description: 'Lieu ou adresse de prise en charge si visible.',
            },
            adresseArrivee: {
              type: 'string',
              description: 'Lieu, rue ou ville de destination si visible.',
            },
            villeArrivee: {
              type: 'string',
              description: "Ville d'arrivée si visible.",
            },
            cpArrivee: {
              type: 'string',
              description: "Code postal d'arrivée si visible.",
            },
          },
          required: ['isRideOffer'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return {
        status: 502,
        body: { error: "Le moteur d'analyse n'a renvoyé aucune donnée lisible." },
      };
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        status: 502,
        body: { error: 'Réponse OCR illisible. Réessayez avec une capture plus nette.' },
      };
    }

    const offer = normalizeRideOffer(parsed);
    return {
      status: 200,
      body: { offer },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const statusMatch = message.match(/\b(400|403|404|429|500|503)\b/);
    const code = statusMatch ? Number(statusMatch[1]) : 502;

    if (code === 429) {
      return {
        status: 429,
        body: {
          error: 'Quota temporairement atteint pour le scan IA. Patientez quelques instants.',
        },
      };
    }
    if (code === 403 || message.includes('API_KEY_INVALID')) {
      return {
        status: 500,
        body: {
          error: 'Clé API invalide ou refusée côté serveur.',
        },
      };
    }
    return {
      status: 502,
      body: {
        error: `Échec de l'analyse OCR : ${message.slice(0, 180)}`,
      },
    };
  }
}
