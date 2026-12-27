import { supabase } from './supabase';
import type { CoursePrivee } from '../types/vtc';

const STORAGE_PREFIX = 'vtc_pilot_priv_durations_v1_';

function readDurationMap(userId?: string): Record<string, number> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k] = n;
    }
    return out;
  } catch {
    return {};
  }
}

function writeDurationMap(userId: string, map: Record<string, number>): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveStoredPrivateDuration(
  userId: string,
  rideId: string,
  durationMin: number
): void {
  if (!userId || !rideId || !Number.isFinite(durationMin) || durationMin <= 0) return;
  const current = readDurationMap(userId);
  current[rideId] = durationMin;
  writeDurationMap(userId, current);
}

export function removeStoredPrivateDuration(userId: string, rideId: string): void {
  if (!userId || !rideId) return;
  const current = readDurationMap(userId);
  if (rideId in current) {
    delete current[rideId];
    writeDurationMap(userId, current);
  }
}

export function getPrivateDurationMap(userId?: string): Record<string, number> {
  return readDurationMap(userId);
}

export function resolvePrivateRideDuration(
  ride: CoursePrivee & { heures?: number | null; duree?: number | null },
  storedMap: Record<string, number>
): number {
  const dbVal = Number(ride.heures ?? ride.duree ?? 0);
  if (Number.isFinite(dbVal) && dbVal > 0) return dbVal;
  const localVal = Number(storedMap[ride.id] ?? 0);
  return Number.isFinite(localVal) && localVal > 0 ? localVal : 0;
}

export interface PrivateRideInsertPayload {
  user_id: string;
  libelle: string;
  montant_ttc: number;
  kilometres: number;
  prix_carburant: number | null;
  consommation: number | null;
  date_course: string;
}

export async function insertPrivateRideWithDuration(
  payload: PrivateRideInsertPayload,
  durationMin: number
): Promise<void> {
  const cleanDuration = Number.isFinite(durationMin) && durationMin > 0 ? Math.round(durationMin) : 0;

  if (cleanDuration > 0) {
    const { data, error } = await supabase
      .from('courses_prives')
      .insert({ ...payload, heures: cleanDuration })
      .select('id')
      .single();

    if (!error) {
      if (data?.id) {
        saveStoredPrivateDuration(payload.user_id, String(data.id), cleanDuration);
      }
      return;
    }

    const msg = `${error.message || ''} ${error.code || ''}`.toLowerCase();
    const isUnknownCol =
      msg.includes('heures') ||
      msg.includes('column') ||
      msg.includes('pgrst204') ||
      msg.includes('42703') ||
      msg.includes('schema cache');

    if (!isUnknownCol) {
      throw error;
    }
  }

  const { data: fallbackData, error: fallbackError } = await supabase
    .from('courses_prives')
    .insert(payload)
    .select('id')
    .single();

  if (fallbackError) throw fallbackError;

  if (cleanDuration > 0 && fallbackData?.id) {
    saveStoredPrivateDuration(payload.user_id, String(fallbackData.id), cleanDuration);
  }
}
