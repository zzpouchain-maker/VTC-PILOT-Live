import { computeCommissionPctFromNetAndEuro } from './platformRideCommission';
import { todayIsoDate } from './format';

export type CsvPlatform = 'Uber' | 'Bolt' | 'Heetch' | 'Autre';
export type CsvAmountMode = 'net_chauffeur' | 'brut_client';

export interface CsvColumnMapping {
  date: number | null;
  amount: number | null;
  commission: number | null;
  distance: number | null;
  duration: number | null;
  depart: number | null;
  arrivee: number | null;
  platform: number | null;
  rowType: number | null;
}

export interface ParsedCsvDocument {
  fileName: string;
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: string[][];
  detectedPlatform: CsvPlatform;
  suggestedMapping: CsvColumnMapping;
  distanceUnit: 'km' | 'mi' | 'm';
  durationUnit: 'min' | 's' | 'auto';
}

export interface MappedCsvRide {
  rowIndex: number;
  dateCourse: string; // YYYY-MM-DD
  plateforme: string;
  caBrut: number; // Net driver payout stored in courses.ca_brut (app convention)
  commissionEuro: number | null;
  commissionPct: number | null;
  kilometres: number;
  heures: number; // minutes in existing courses.heures schema
  adresseDepart: string | null;
  adresseArrivee: string | null;
  rawSummary: string;
  isDuplicate: boolean;
  isSkippedSummary: boolean;
  error: string | null;
  selected: boolean;
}

export interface ExistingRideFingerprintSource {
  date_course: string;
  plateforme?: string | null;
  ca_brut?: number | null;
  kilometres?: number | null;
}

export const CSV_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_RIDES = 500;

function normalizeHeader(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanText(val: string | undefined, maxLen = 160): string | null {
  if (!val) return null;
  const cleaned = val
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function detectDelimiter(sampleText: string): ',' | ';' | '\t' {
  const firstLines = sampleText.split(/\r?\n/).slice(0, 8).filter((l) => l.trim().length > 0);
  const candidates: Array<',' | ';' | '\t'> = [';', ',', '\t'];
  let bestDelim: ',' | ';' | '\t' = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = firstLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            i += 1;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delim && !inQuotes) {
          count += 1;
        }
      }
      return count;
    });
    const avg = counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0;
    const min = counts.length ? Math.min(...counts) : 0;
    const score = avg > 0 ? avg + min * 0.5 : 0;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

export function parseCsvMatrix(text: string, delimiter: ',' | ';' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.trim() === '') {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
      continue;
    }

    if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      i += 1;
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);

  return rows;
}

function findHeaderIndex(normHeaders: string[], patterns: RegExp[], exclude: RegExp[] = []): number | null {
  for (const pattern of patterns) {
    const idx = normHeaders.findIndex(
      (h) => h.length > 0 && pattern.test(h) && !exclude.some((ex) => ex.test(h))
    );
    if (idx !== -1) return idx;
  }
  return null;
}

export function detectPlatform(fileName: string, headers: string[], rows: string[][]): CsvPlatform {
  const joinedHeaders = normalizeHeader(headers.join(' '));
  const normFile = normalizeHeader(fileName);

  if (/\buber\b/.test(normFile)) return 'Uber';
  if (/\bbolt\b/.test(normFile) || /\btaxify\b/.test(normFile)) return 'Bolt';
  if (/\bheetch\b/.test(normFile)) return 'Heetch';

  if (/\buber\b/.test(joinedHeaders) || /\buuid du trajet\b|\btrip uuid\b|\byour earnings\b|\brevenus totaux\b/.test(joinedHeaders)) {
    return 'Uber';
  }
  if (/\bbolt\b/.test(joinedHeaders) || /\border date\b|\bride price\b|\bcommission bolt\b|\bcout du trajet\b/.test(joinedHeaders)) {
    return 'Bolt';
  }
  if (/\bheetch\b/.test(joinedHeaders) || /\bmontant chauffeur\b|\bgain heetch\b/.test(joinedHeaders)) {
    return 'Heetch';
  }

  const sampleCells = rows.slice(0, 15).map((r) => normalizeHeader(r.join(' '))).join(' ');
  if (/\buber\b/.test(sampleCells)) return 'Uber';
  if (/\bbolt\b/.test(sampleCells)) return 'Bolt';
  if (/\bheetch\b/.test(sampleCells)) return 'Heetch';

  return 'Uber';
}

export function suggestColumnMapping(headers: string[]): {
  mapping: CsvColumnMapping;
  distanceUnit: 'km' | 'mi' | 'm';
  durationUnit: 'min' | 's' | 'auto';
} {
  const norm = headers.map(normalizeHeader);

  const date = findHeaderIndex(norm, [
    /\bdate (de la )?course\b/,
    /\bdate de commande\b/,
    /\bheure de (la )?demande\b/,
    /\bdate et heure\b/,
    /\brequest time\b/,
    /\border date\b/,
    /\btrip date\b/,
    /\bdate\b/,
    /\bcreated\b/,
    /\bhorodatage\b/,
  ]);

  const amount = findHeaderIndex(
    norm,
    [
      /\bvos gains\b/,
      /\bgains? nets?\b/,
      /\brevenus? nets?\b/,
      /\bmontant chauffeur\b/,
      /\bmontant net\b/,
      /\bnet (driver|earnings|payout|total)?\b/,
      /\byour earnings\b/,
      /\bdriver earnings\b/,
      /\bprix de la course\b/,
      /\btotal verse\b/,
      /\bversement\b/,
      /\brevenu\b/,
      /\bgain\b/,
      /\bfare\b/,
      /\bamount\b/,
      /\bmontant\b/,
      /\bprix\b/,
      /\bca brut\b/,
    ],
    [/\bcommission\b/, /\bfrais de service\b/, /\bservice fee\b/, /\bpourboire\b/, /\btip\b/, /\bbonus\b/, /\bkm\b/, /\bheure\b/, /\btva\b/, /\bvat\b/]
  );

  const commission = findHeaderIndex(norm, [
    /\bcommission\b/,
    /\bfrais de service\b/,
    /\bfrais plateforme\b/,
    /\bservice fee\b/,
    /\bplatform fee\b/,
    /\bbolt fee\b/,
    /\buber fee\b/,
    /\bheetch fee\b/,
    /\bfrais\b/,
  ]);

  const distance = findHeaderIndex(
    norm,
    [
      /\bdistance totale\b/,
      /\bdistance \(km\)\b/,
      /\bdistance \(mi\)\b/,
      /\bdistance \(m\)\b/,
      /\bkilometres?\b/,
      /\bdistance\b/,
      /\bkm\b/,
      /\bmiles\b/,
    ],
    [/\beuro\b/, /\b€\b/, /\bprix\b/, /\btarif\b/]
  );

  const duration = findHeaderIndex(
    norm,
    [
      /\bduree totale\b/,
      /\bduree \(min\)\b/,
      /\bduree \(s\)\b/,
      /\bduree\b/,
      /\bduration\b/,
      /\btemps\b/,
      /\bminutes?\b/,
    ],
    [/\bdate\b/, /\bdemande\b/, /\bheure de\b/, /\bpickup time\b/]
  );

  const depart = findHeaderIndex(norm, [
    /\badresse (de )?depart\b/,
    /\blieu de prise en charge\b/,
    /\bpoint de depart\b/,
    /\bprise en charge\b/,
    /\bpickup address\b/,
    /\bpickup location\b/,
    /\bpickup\b/,
    /\bdepart\b/,
    /\borigine\b/,
  ]);

  const arrivee = findHeaderIndex(norm, [
    /\badresse (d )?arrivee\b/,
    /\blieu de destination\b/,
    /\bdestination\b/,
    /\bdropoff address\b/,
    /\bdropoff location\b/,
    /\bdropoff\b/,
    /\barrivee\b/,
  ]);

  const platform = findHeaderIndex(norm, [
    /\bplateforme\b/,
    /\bapplication\b/,
    /\bplatform\b/,
    /\bsource\b/,
  ]);

  const rowType = findHeaderIndex(norm, [
    /\btype (d )?(operation|course|ligne|transaction)\b/,
    /\bstatut\b/,
    /\bstatus\b/,
    /\bcategory\b/,
    /\bcategorie\b/,
    /\btype\b/,
  ]);

  let distanceUnit: 'km' | 'mi' | 'm' = 'km';
  if (distance !== null) {
    const h = norm[distance];
    if (/\bmi\b|\bmiles\b/.test(h)) distanceUnit = 'mi';
    else if (/\bmetres?\b|\bmeters?\b|\(m\)/.test(h)) distanceUnit = 'm';
  }

  let durationUnit: 'min' | 's' | 'auto' = 'auto';
  if (duration !== null) {
    const h = norm[duration];
    if (/\bsec\b|\bseconds?\b|\bsecondes?\b|\(s\)/.test(h)) durationUnit = 's';
    else if (/\bmin\b|\bminutes?\b/.test(h)) durationUnit = 'min';
  }

  return {
    mapping: { date, amount, commission, distance, duration, depart, arrivee, platform, rowType },
    distanceUnit,
    durationUnit,
  };
}

export async function readCsvFile(file: File): Promise<ParsedCsvDocument> {
  if (file.size > CSV_MAX_FILE_BYTES) {
    throw new Error('Fichier trop volumineux (max 5 Mo).');
  }

  const buffer = await file.arrayBuffer();
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  // If replacement characters indicate Windows-1252/Latin-1 French export, retry
  if (text.includes('\uFFFD')) {
    try {
      text = new TextDecoder('windows-1252').decode(buffer);
    } catch {
      // Keep UTF-8 fallback
    }
  }

  const delimiter = detectDelimiter(text);
  const matrix = parseCsvMatrix(text, delimiter);
  if (matrix.length < 2) {
    throw new Error('Le fichier CSV ne contient pas assez de lignes (en-tête + courses).');
  }

  // Find the most likely header row (Uber/Bolt exports sometimes prepend 1-3 metadata lines)
  let headerRowIdx = 0;
  let bestCols = 0;
  for (let i = 0; i < Math.min(6, matrix.length - 1); i += 1) {
    const cols = matrix[i].filter((c) => c.trim().length > 0).length;
    if (cols > bestCols && cols >= 3) {
      bestCols = cols;
      headerRowIdx = i;
    }
  }

  const headers = matrix[headerRowIdx].map((h, i) => h.trim() || `Colonne ${i + 1}`);
  const rows = matrix.slice(headerRowIdx + 1).filter((r) => r.some((c) => c.trim().length > 0));
  const detectedPlatform = detectPlatform(file.name, headers, rows);
  const { mapping, distanceUnit, durationUnit } = suggestColumnMapping(headers);

  return {
    fileName: file.name,
    delimiter,
    headers,
    rows,
    detectedPlatform,
    suggestedMapping: mapping,
    distanceUnit,
    durationUnit,
  };
}

export function parseLocalizedNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw
    .replace(/[\u00A0\u202F\s]/g, '')
    .replace(/[€$£]/g, '')
    .replace(/(km|mi|min|m|eur|chf)$/i, '')
    .trim();

  if (!s || s === '-' || s === '—' || s === 'N/A') return null;

  const isNegative = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));
  s = s.replace(/^[+-]/, '').replace(/^\(|\)$/g, '');

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 3) {
      s = `${parts[0]}.${parts[1]}`;
    } else {
      s = parts.join('');
    }
  }

  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  return isNegative ? -Math.abs(num) : num;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, janv: 1, janvier: 1, january: 1,
  feb: 2, fev: 2, fevr: 2, fevrier: 2, february: 2,
  mar: 3, mars: 3, march: 3,
  apr: 4, avr: 4, avril: 4, april: 4,
  may: 5, mai: 5,
  jun: 6, juin: 6, june: 6,
  jul: 7, juil: 7, juillet: 7, july: 7,
  aug: 8, aou: 8, aout: 8, august: 8,
  sep: 9, sept: 9, septembre: 9, september: 9,
  oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11,
  dec: 12, decembre: 12, december: 12,
};

function toIsoDateParts(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseCsvDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional time)
  const iso = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    return toIsoDateParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY
  const dmy = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (dmy) {
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    // Default European DD/MM/YYYY unless second token > 12
    if (p2 > 12 && p1 <= 12) {
      return toIsoDateParts(year, p1, p2);
    }
    return toIsoDateParts(year, p2, p1);
  }

  // Named months: "12 déc. 2026" or "Dec 12, 2026"
  const norm = normalizeHeader(s);
  const frNamed = norm.match(/\b(\d{1,2}) ([a-z]+) (\d{4})\b/);
  if (frNamed && MONTH_MAP[frNamed[2]]) {
    return toIsoDateParts(Number(frNamed[3]), MONTH_MAP[frNamed[2]], Number(frNamed[1]));
  }
  const enNamed = norm.match(/\b([a-z]+) (\d{1,2}) (\d{4})\b/);
  if (enNamed && MONTH_MAP[enNamed[1]]) {
    return toIsoDateParts(Number(enNamed[3]), MONTH_MAP[enNamed[1]], Number(enNamed[2]));
  }

  const fallback = new Date(s);
  if (!Number.isNaN(fallback.getTime())) {
    return toIsoDateParts(fallback.getFullYear(), fallback.getMonth() + 1, fallback.getDate());
  }

  return null;
}

export function parseDurationMinutes(
  raw: string | undefined,
  unit: 'min' | 's' | 'auto'
): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  if (!s) return 0;

  // HH:MM:SS or MM:SS
  const colon = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colon) {
    if (colon[3] !== undefined) {
      return Math.round(Number(colon[1]) * 60 + Number(colon[2]) + Number(colon[3]) / 60);
    }
    return Math.round(Number(colon[1]) + Number(colon[2]) / 60);
  }

  // "1h 25", "1h25m", "1 h 10 min"
  const hm = s.match(/(\d+)\s*h\s*(\d{1,2})?/);
  if (hm) {
    return Number(hm[1]) * 60 + (hm[2] ? Number(hm[2]) : 0);
  }

  const num = parseLocalizedNumber(s);
  if (num === null || num <= 0) return 0;

  if (unit === 's' || /\bsec\b|\bs$/.test(s)) {
    return Math.round(num / 60);
  }
  if (unit === 'auto' && num > 240 && Number.isInteger(num)) {
    // Likely raw seconds if integer > 4 hours
    return Math.round(num / 60);
  }
  return Math.round(num);
}

function buildFingerprint(dateCourse: string, platform: string, caBrut: number, km: number): string {
  const normPlat = platform.trim().toLowerCase();
  const cents = Math.round(caBrut * 100);
  const kmTenths = Math.round(km * 10);
  return `${dateCourse}|${normPlat}|${cents}|${kmTenths}`;
}

function isSummaryOrNonRideRow(row: string[], mapping: CsvColumnMapping): boolean {
  const rowTypeVal = mapping.rowType !== null ? normalizeHeader(row[mapping.rowType] || '') : '';
  if (rowTypeVal) {
    if (/annul|cancel|total|somme|payout|versement|remboursement|refund|ajuste|adjust/.test(rowTypeVal)) {
      return true;
    }
  }
  const firstCell = normalizeHeader(row[0] || '');
  if (/^total\b|^sous total\b|^somme\b|^grand total\b/.test(firstCell)) {
    return true;
  }
  return false;
}

export function buildMappedCsvRides(params: {
  doc: ParsedCsvDocument;
  mapping: CsvColumnMapping;
  defaultPlatform: string;
  amountMode: CsvAmountMode;
  existingRides: ExistingRideFingerprintSource[];
  getDefaultCommissionPct: (platform: string) => number;
}): MappedCsvRide[] {
  const { doc, mapping, defaultPlatform, amountMode, existingRides, getDefaultCommissionPct } = params;

  const existingFingerprints = new Set(
    existingRides.map((r) =>
      buildFingerprint(
        String(r.date_course || '').slice(0, 10),
        String(r.plateforme || ''),
        Number(r.ca_brut || 0),
        Number(r.kilometres || 0)
      )
    )
  );
  const seenInBatch = new Set<string>();

  const out: MappedCsvRide[] = [];
  const maxRows = Math.min(doc.rows.length, CSV_MAX_RIDES);

  for (let i = 0; i < maxRows; i += 1) {
    const row = doc.rows[i];
    const isSkippedSummary = isSummaryOrNonRideRow(row, mapping);

    const rawPlat = mapping.platform !== null ? cleanText(row[mapping.platform], 40) : null;
    const plat = rawPlat || defaultPlatform || 'Autre';

    const rawDate = mapping.date !== null ? row[mapping.date] : undefined;
    const parsedDate = parseCsvDate(rawDate);
    const dateCourse = parsedDate || todayIsoDate();

    const rawAmt = mapping.amount !== null ? parseLocalizedNumber(row[mapping.amount]) : null;
    const rawComm = mapping.commission !== null ? parseLocalizedNumber(row[mapping.commission]) : null;
    const absComm = rawComm !== null ? Math.abs(rawComm) : null;

    let netAmount = rawAmt !== null ? rawAmt : 0;
    if (amountMode === 'brut_client' && absComm !== null && netAmount > absComm) {
      netAmount = netAmount - absComm;
    }
    netAmount = Math.round(netAmount * 100) / 100;

    let distanceKm = mapping.distance !== null ? parseLocalizedNumber(row[mapping.distance]) ?? 0 : 0;
    if (distanceKm < 0) distanceKm = Math.abs(distanceKm);
    if (doc.distanceUnit === 'mi') distanceKm *= 1.60934;
    else if (doc.distanceUnit === 'm') distanceKm /= 1000;
    distanceKm = Math.round(distanceKm * 100) / 100;

    const durationMin =
      mapping.duration !== null ? parseDurationMinutes(row[mapping.duration], doc.durationUnit) : 0;

    const adresseDepart = mapping.depart !== null ? cleanText(row[mapping.depart], 160) : null;
    const adresseArrivee = mapping.arrivee !== null ? cleanText(row[mapping.arrivee], 160) : null;

    let commissionPct: number | null = null;
    if (absComm !== null && absComm > 0 && netAmount > 0) {
      commissionPct = Math.round(computeCommissionPctFromNetAndEuro(netAmount, absComm) * 100) / 100;
    } else {
      commissionPct = getDefaultCommissionPct(plat);
    }

    let error: string | null = null;
    if (isSkippedSummary) {
      error = 'Ligne ignorée (total / annulée / ajustement)';
    } else if (mapping.amount === null) {
      error = 'Colonne montant non associée';
    } else if (netAmount <= 0) {
      error = 'Montant invalide ou nul';
    } else if (mapping.date !== null && !parsedDate) {
      error = 'Date illisible';
    }

    const fp = buildFingerprint(dateCourse, plat, netAmount, distanceKm);
    const isDuplicate = !error && (existingFingerprints.has(fp) || seenInBatch.has(fp));
    if (!error) {
      seenInBatch.add(fp);
    }

    const rawSummary =
      adresseDepart && adresseArrivee
        ? `${adresseDepart} → ${adresseArrivee}`
        : adresseArrivee || adresseDepart || `Ligne ${i + 2}`;

    out.push({
      rowIndex: i,
      dateCourse,
      plateforme: plat,
      caBrut: Math.max(0, netAmount),
      commissionEuro: absComm,
      commissionPct,
      kilometres: distanceKm,
      heures: durationMin,
      adresseDepart,
      adresseArrivee,
      rawSummary,
      isDuplicate,
      isSkippedSummary,
      error,
      selected: !error && !isDuplicate,
    });
  }

  return out;
}

export function buildSampleCsvContent(): string {
  return [
    'Date;Plateforme;Vos gains (€);Commission (€);Distance (km);Durée (min);Prise en charge;Destination',
    `${todayIsoDate()};Uber;24,50;8,17;12,4;24;Paris 8e;Aéroport Orly`,
    `${todayIsoDate()};Bolt;18,20;4,55;8,6;17;Gare de Lyon;La Défense`,
    `${todayIsoDate()};Heetch;14,80;2,61;7,1;15;Bastille;République`,
  ].join('\n');
}
