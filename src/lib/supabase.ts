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

export async function invokeAnalyseCourse(imageUrl: string, ocrJobId: string, accessToken?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: SUPABASE_ANON_KEY,
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(`${SUPABASE_URL}/functions/v1/analyse-course`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ imageUrl, ocrJobId }),
  });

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
