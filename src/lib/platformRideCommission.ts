import { supabase } from './supabase';
import type { CoursePlateforme } from '../types/vtc';

const STORAGE_PREFIX = 'vtc_pilot_plat_commissions_v1_';

function readCommissionMap(userId?: string): Record<string, number> {
  if (!userId) return {};
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0 && n < 100) {
        out[k] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeCommissionMap(userId: string, map: Record<string, number>): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getPlatformCommissionMap(userId?: string): Record<string, number> {
  return readCommissionMap(userId);
}

export function saveStoredPlatformCommission(
  userId: string,
  rideId: string,
  commissionPct: number
): void {
  if (!userId || !rideId || !Number.isFinite(commissionPct)) return;
  const clamped = Math.min(99, Math.max(0, commissionPct));
  const current = readCommissionMap(userId);
  current[rideId] = clamped;
  writeCommissionMap(userId, current);
}

export function removeStoredPlatformCommission(userId: string, rideId: string): void {
  if (!userId || !rideId) return;
  const current = readCommissionMap(userId);
  if (rideId in current) {
    delete current[rideId];
    writeCommissionMap(userId, current);
  }
}

export function resolvePlatformCommissionPct(
  ride: CoursePlateforme,
  storedMap: Record<string, number>,
  getDefaultCommission: (platform: string) => number
): number {
  const override = storedMap[ride.id];
  if (override !== undefined && Number.isFinite(override)) {
    return Math.min(99, Math.max(0, override));
  }
  return Math.min(99, Math.max(0, getDefaultCommission(ride.plateforme || 'Uber')));
}

export function computeCommissionEuroFromNet(netDriverAmount: number, pct: number): number {
  if (!Number.isFinite(netDriverAmount) || netDriverAmount <= 0) return 0;
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) return 0;
  return netDriverAmount / (1 - pct / 100) - netDriverAmount;
}

export function computeCommissionPctFromNetAndEuro(
  netDriverAmount: number,
  euroAmount: number
): number {
  if (!Number.isFinite(euroAmount) || euroAmount <= 0) return 0;
  if (!Number.isFinite(netDriverAmount) || netDriverAmount <= 0) return 0;
  const clientTotal = netDriverAmount + euroAmount;
  if (clientTotal <= 0) return 0;
  return Math.min(99, Math.max(0, (euroAmount / clientTotal) * 100));
}

export interface PlatformRideInsertPayload {
  user_id: string;
  plateforme: string;
  ca_brut: number;
  kilometres: number;
  heures: number;
  adresse_depart: string | null;
  adresse_arrivee: string | null;
  prix_carburant: number | null;
  consommation: number | null;
  date_course: string;
}

export async function insertPlatformRideWithCommission(
  payload: PlatformRideInsertPayload,
  commissionPct: number
): Promise<void> {
  const { data, error } = await supabase
    .from('courses')
    .insert(payload)
    .select('id')
    .single();

  if (error) throw error;

  if (data?.id && Number.isFinite(commissionPct)) {
    saveStoredPlatformCommission(payload.user_id, String(data.id), commissionPct);
  }
}
