import { FuelFillUpRecord } from '../types/vtc';

export const FUEL_TYPE_OPTIONS = [
  'Gazole',
  'SP95-E10',
  'SP95',
  'SP98',
  'E85',
  'GPL',
  'AdBlue',
  'Autre',
];

export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function round3(val: number): number {
  return Math.round(val * 1000) / 1000;
}

export function generateFuelId(): string {
  return `carb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeFuelLogs(raw?: FuelFillUpRecord[] | null): FuelFillUpRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (r) =>
      r &&
      typeof r === 'object' &&
      typeof r.id === 'string' &&
      typeof r.date === 'string' &&
      Number.isFinite(Number(r.odometreKm)) &&
      Number.isFinite(Number(r.litres))
  );
}

/**
 * Recomputes consecutive distance (`kmParcourus`) and real fuel consumption (`consoReelleL100`)
 * using exact full-tank-to-full-tank logic so partial fill-ups between full tanks are summed
 * accurately instead of skewing L/100 km.
 * Returns records sorted newest first for display.
 */
export function recomputeFuelMetrics(records: FuelFillUpRecord[]): FuelFillUpRecord[] {
  const chronological = [...records].sort((a, b) => {
    const byDate = (a.date || '').localeCompare(b.date || '');
    if (byDate !== 0) return byDate;
    const byKm = Number(a.odometreKm || 0) - Number(b.odometreKm || 0);
    if (byKm !== 0) return byKm;
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });

  const computed: FuelFillUpRecord[] = [];
  let lastFullIndex = -1;

  for (let i = 0; i < chronological.length; i++) {
    const curr = chronological[i];
    const prev = i > 0 ? chronological[i - 1] : null;
    const currOdo = Number(curr.odometreKm || 0);
    const prevOdo = prev ? Number(prev.odometreKm || 0) : 0;

    const kmParcourus =
      prev && currOdo > prevOdo && prevOdo > 0 ? Math.round(currOdo - prevOdo) : null;

    let consoReelleL100: number | null = null;
    if (curr.pleinComplet && lastFullIndex >= 0) {
      const prevFull = chronological[lastFullIndex];
      const deltaKm = currOdo - Number(prevFull.odometreKm || 0);
      let cycleLitres = 0;
      for (let k = lastFullIndex + 1; k <= i; k++) {
        cycleLitres += Math.max(0, Number(chronological[k].litres || 0));
      }
      if (deltaKm >= 10 && deltaKm <= 3500 && cycleLitres > 0) {
        const rawConso = (cycleLitres / deltaKm) * 100;
        if (rawConso >= 1 && rawConso <= 40) {
          consoReelleL100 = round2(rawConso);
        }
      }
    }

    if (curr.pleinComplet) {
      lastFullIndex = i;
    }

    computed.push({
      ...curr,
      kmParcourus,
      consoReelleL100,
    });
  }

  return computed.reverse();
}

export interface FuelSummaryStats {
  count: number;
  totalLitres: number;
  totalHt: number;
  totalTva: number;
  totalTtc: number;
  totalKmParcourus: number;
  avgConsoL100: number | null;
  lastConsoL100: number | null;
  avgPrixLitre: number | null;
  latestPrixLitre: number | null;
  coutParKm: number | null;
  validConsoIntervals: number;
}

export function computeFuelSummary(records: FuelFillUpRecord[]): FuelSummaryStats {
  if (records.length === 0) {
    return {
      count: 0,
      totalLitres: 0,
      totalHt: 0,
      totalTva: 0,
      totalTtc: 0,
      totalKmParcourus: 0,
      avgConsoL100: null,
      lastConsoL100: null,
      avgPrixLitre: null,
      latestPrixLitre: null,
      coutParKm: null,
      validConsoIntervals: 0,
    };
  }

  // Chronological order for accurate full-tank interval weighting
  const chronological = [...recomputeFuelMetrics(records)].reverse();

  let totalLitres = 0;
  let totalHt = 0;
  let totalTva = 0;
  let totalTtc = 0;
  let totalKmParcourus = 0;
  let latestPrixLitre: number | null = null;
  let lastConsoL100: number | null = null;

  let cycleKmSum = 0;
  let cycleLitresSum = 0;
  let validConsoIntervals = 0;
  let lastFullIndex = -1;

  for (let i = 0; i < chronological.length; i++) {
    const rec = chronological[i];
    totalLitres += Math.max(0, Number(rec.litres || 0));
    totalHt += Math.max(0, Number(rec.montantHt || 0));
    totalTva += Math.max(0, Number(rec.montantTva || 0));
    totalTtc += Math.max(0, Number(rec.montantTtc || 0));
    if (rec.kmParcourus && rec.kmParcourus > 0) {
      totalKmParcourus += rec.kmParcourus;
    }
    if (rec.prixLitre > 0) {
      latestPrixLitre = rec.prixLitre;
    }
    if (rec.consoReelleL100 && rec.consoReelleL100 > 0) {
      lastConsoL100 = rec.consoReelleL100;
    }

    if (rec.pleinComplet && lastFullIndex >= 0) {
      const prevFull = chronological[lastFullIndex];
      const deltaKm = Number(rec.odometreKm || 0) - Number(prevFull.odometreKm || 0);
      let intervalLitres = 0;
      for (let k = lastFullIndex + 1; k <= i; k++) {
        intervalLitres += Math.max(0, Number(chronological[k].litres || 0));
      }
      if (deltaKm >= 10 && deltaKm <= 3500 && intervalLitres > 0) {
        const rawConso = (intervalLitres / deltaKm) * 100;
        if (rawConso >= 1 && rawConso <= 40) {
          cycleKmSum += deltaKm;
          cycleLitresSum += intervalLitres;
          validConsoIntervals += 1;
        }
      }
    }
    if (rec.pleinComplet) {
      lastFullIndex = i;
    }
  }

  const avgConsoL100 =
    cycleKmSum > 0 && cycleLitresSum > 0 ? round2((cycleLitresSum / cycleKmSum) * 100) : null;
  const avgPrixLitre = totalLitres > 0 && totalTtc > 0 ? round3(totalTtc / totalLitres) : null;
  const coutParKm =
    totalKmParcourus > 0 && totalTtc > 0 ? round2(totalTtc / totalKmParcourus) : null;

  return {
    count: records.length,
    totalLitres: round2(totalLitres),
    totalHt: round2(totalHt),
    totalTva: round2(totalTva),
    totalTtc: round2(totalTtc),
    totalKmParcourus: Math.round(totalKmParcourus),
    avgConsoL100,
    lastConsoL100,
    avgPrixLitre,
    latestPrixLitre,
    coutParKm,
    validConsoIntervals,
  };
}

export function buildFuelExpenseLabel(record: {
  station?: string;
  carburant?: string;
  litres: number;
}): string {
  const details = record.station?.trim() || record.carburant?.trim() || 'Plein';
  const litresFormatted = record.litres.toFixed(1).replace('.', ',');
  return `Carburant — ${details} (${litresFormatted} L)`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Impossible de lire le fichier image.'));
    };
    reader.onerror = () => reject(new Error('Erreur lors de la lecture du fichier image.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses mobile receipt photos to max 1600 px JPEG for fast & reliable OCR uploads.
 * Falls back to raw Data URL for formats the browser canvas cannot decode (e.g. HEIC on desktop).
 */
export async function compressReceiptImage(file: File): Promise<{
  base64: string;
  mimeType: string;
  previewUrl: string;
}> {
  const fallbackMime = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';

  try {
    const dataUrl = await readFileAsDataUrl(file);
    const img = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = dataUrl;
    });

    if (!loaded || img.naturalWidth === 0 || img.naturalHeight === 0) {
      return { base64: dataUrl, mimeType: fallbackMime, previewUrl: dataUrl };
    }

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { base64: dataUrl, mimeType: fallbackMime, previewUrl: dataUrl };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const compressed = canvas.toDataURL('image/jpeg', 0.84);
    return {
      base64: compressed,
      mimeType: 'image/jpeg',
      previewUrl: compressed,
    };
  } catch {
    const raw = await readFileAsDataUrl(file);
    return { base64: raw, mimeType: fallbackMime, previewUrl: raw };
  }
}
