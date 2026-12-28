import { createClient } from '@supabase/supabase-js';

const rawSupabaseUrl =
  import.meta.env.VITE_SUPABASE_URL || 'https://fmbzcanhdyzjbdoggnmp.supabase.co';

export const SUPABASE_URL = (() => {
  try {
    return new URL(rawSupabaseUrl).origin;
  } catch {
    return 'https://fmbzcanhdyzjbdoggnmp.supabase.co';
  }
})();

export const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtYnpjYW5oZHl6amJkb2dnbm1wIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI1MDg0NDAsImV4cCI6MjEwODA4NDQ0MH0.ZbBXvZv-KIQiHSp_ivTQYKPrncY_geJS-SwRrfBantg';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export interface ServerRideOfferResult {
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

export interface ServerAnalyseCourseQuota {
  allowed?: boolean;
  unlimited?: boolean;
  used?: number;
  limit?: number;
  remaining?: number;
  date?: string;
}

export async function invokeServerAnalyseCourse(params: {
  imageBase64: string;
  mimeType: string;
  accessToken?: string;
}): Promise<{ offer: ServerRideOfferResult; quota?: ServerAnalyseCourseQuota }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 25000);

  let response: Response;
  try {
    response = await fetch('/api/analyse-course', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Délai d’analyse dépassé — vérifiez votre connexion.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const text = await response.text();
  let parsed: { offer?: ServerRideOfferResult; quota?: ServerAnalyseCourseQuota; error?: string } = {};
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new Error(`Réponse serveur OCR invalide (${response.status}).`);
  }

  if (!response.ok || !parsed.offer) {
    const err = new Error(parsed.error || `Erreur analyse OCR (${response.status})`) as Error & {
      status?: number;
      quota?: ServerAnalyseCourseQuota;
    };
    err.status = response.status;
    err.quota = parsed.quota;
    throw err;
  }

  return { offer: parsed.offer, quota: parsed.quota };
}

export async function invokeAnalyseCourse(imageUrl: string, ocrJobId: string, accessToken?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_ANON_KEY,
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 25000);

  let response: Response;
  try {
    response = await fetch(`${SUPABASE_URL}/functions/v1/analyse-course`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageUrl, ocrJobId }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Délai d’analyse dépassé — vérifiez votre connexion.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }

  if (!response.ok) {
    throw new Error(
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `Erreur analyse-course (${response.status})`
    );
  }

  return parsed;
}
