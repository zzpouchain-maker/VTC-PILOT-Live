import { formatDateFr, formatNumber } from './format';
import {
  ChargeFixe,
  CoursePlateforme,
  CoursePrivee,
  DepensePonctuelle,
  DriverSettings,
} from '../types/vtc';

export interface MonthlyExportSummary {
  monthLabel: string;
  year: number;
  monthIndex: number; // 0..11
  driverEmail: string;
  settings: DriverSettings;
  caPlateforme: number;
  caClientPlateforme: number;
  commissionPlateforme: number;
  caPrive: number;
  caTotal: number;
  kmMois: number;
  coutCarburant: number;
  totalFixes: number;
  totalPonctuelles: number;
  tvaPlateforme: number;
  tvaPrivee: number;
  tvaAReverser: number;
  totalCharges: number;
  margeNette: number;
  salaireSouhaite: number;
  resteAvantUrssaf: number;
  urssafEstimee: number;
  resteApresUrssaf: number;
  nbCourses: number;
  joursTravailles: number;
  moyenneJour: number;
  weeklyCa: Array<{
    label: string;
    rangeLabel: string;
    ca_semaine: number;
    km_semaine: number;
    nb_courses: number;
  }>;
}

export interface MonthlyExportData {
  summary: MonthlyExportSummary;
  platRides: Array<{
    ride: CoursePlateforme;
    commissionPct: number;
    clientTotal: number;
    fuelCost: number;
  }>;
  privRides: Array<{
    ride: CoursePrivee;
    fuelCost: number;
  }>;
  fixedCharges: Array<{
    active: ChargeFixe;
    isInherited: boolean;
  }>;
  ponctuelles: DepensePonctuelle[];
}

function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function csvCell(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

function csvNum(val: number, decimals = 2): string {
  return val.toFixed(decimals).replace('.', ',');
}

export function downloadMonthlyAccountingCsv(data: MonthlyExportData) {
  const { summary, platRides, privRides, fixedCharges, ponctuelles } = data;
  const rows: string[][] = [];
  const isTva = summary.settings.tvaApplicable !== false;

  rows.push(['VTC-PROFIT LIVE — EXPORT COMPTABLE MENSUEL']);
  rows.push(['Mois', summary.monthLabel]);
  rows.push(['Chauffeur', summary.driverEmail || 'Compte chauffeur']);
  rows.push([
    'Statut fiscal',
    `${summary.settings.statutFiscal}${summary.settings.acre ? ' (ACRE)' : ''}`,
  ]);
  rows.push(['Taux cotisations URSSAF (%)', csvNum(summary.settings.tauxCotisationSociete, 1)]);
  rows.push(['Option TVA (10%)', isTva ? 'Activee' : 'Desactivee (franchise en base)']);
  rows.push(['Genere le', new Date().toLocaleString('fr-FR')]);
  rows.push([]);

  rows.push(['1. SYNTHESE FINANCIERE DU MOIS', 'Montant (EUR) / Valeur']);
  rows.push(['Courses Plateformes (percu chauffeur)', csvNum(summary.caPlateforme)]);
  rows.push(['Total client plateformes (base TVA)', csvNum(summary.caClientPlateforme)]);
  rows.push(['Commissions plateformes estimees', csvNum(summary.commissionPlateforme)]);
  rows.push(['Courses Privees', csvNum(summary.caPrive)]);
  rows.push(['CA Total percu', csvNum(summary.caTotal)]);
  rows.push(['Carburant estime', csvNum(summary.coutCarburant)]);
  rows.push(['Frais fixes du mois', csvNum(summary.totalFixes)]);
  rows.push(['Depenses ponctuelles du mois', csvNum(summary.totalPonctuelles)]);
  rows.push(['TVA collectee a reverser', csvNum(summary.tvaAReverser)]);
  rows.push(['Total des charges', csvNum(summary.totalCharges)]);
  rows.push(['Marge nette finale', csvNum(summary.margeNette)]);
  rows.push(['Salaire souhaite', csvNum(summary.salaireSouhaite)]);
  rows.push(['Reste avant URSSAF', csvNum(summary.resteAvantUrssaf)]);
  rows.push(['URSSAF estimee sur salaire', csvNum(summary.urssafEstimee)]);
  rows.push(['Reste apres URSSAF', csvNum(summary.resteApresUrssaf)]);
  rows.push(['Nombre de courses', String(summary.nbCourses)]);
  rows.push(['Kilometres parcourus', csvNum(summary.kmMois, 1)]);
  rows.push(['Jours travailles', String(summary.joursTravailles)]);
  rows.push(['Moyenne CA / jour travaille', csvNum(summary.moyenneJour)]);
  rows.push([]);

  rows.push(['2. DETAIL PAR SEMAINE', 'Periode', 'Courses', 'Km', 'CA percu (EUR)']);
  summary.weeklyCa.forEach((w) => {
    rows.push([
      w.label,
      w.rangeLabel,
      String(w.nb_courses),
      csvNum(w.km_semaine, 1),
      csvNum(w.ca_semaine),
    ]);
  });
  rows.push([]);

  rows.push(['3. FRAIS FIXES ACTIFS', 'Statut', "Date d'effet", 'Montant (EUR)']);
  if (fixedCharges.length === 0) {
    rows.push(['Aucun frais fixe ce mois', '', '', '0,00']);
  } else {
    fixedCharges.forEach((item) => {
      rows.push([
        item.active.nom,
        item.isInherited ? 'Reconduit' : 'Cree/Mis a jour',
        formatDateFr(item.active.date_charge),
        csvNum(Number(item.active.montant || 0)),
      ]);
    });
  }
  rows.push([]);

  rows.push(['4. DEPENSES PONCTUELLES', 'Date', 'Montant (EUR)']);
  if (ponctuelles.length === 0) {
    rows.push(['Aucune depense ponctuelle', '', '0,00']);
  } else {
    ponctuelles.forEach((d) => {
      rows.push([d.libelle, formatDateFr(d.date_depense), csvNum(Number(d.montant || 0))]);
    });
  }
  rows.push([]);

  rows.push([
    '5. DETAIL DES COURSES',
    'Date',
    'Type / Plateforme',
    'Trajet / Libelle',
    'Km',
    'Duree (min)',
    'Montant percu (EUR)',
    'Comm. (%)',
    'Total client estime (EUR)',
    'Carburant estime (EUR)',
  ]);

  const combinedRows = [
    ...platRides.map(({ ride, commissionPct, clientTotal, fuelCost }) => ({
      sortTs: new Date(ride.date_course).getTime() || 0,
      cols: [
        'Plateforme',
        formatDateFr(ride.date_course),
        ride.plateforme || 'Plateforme',
        ride.adresse_depart && ride.adresse_arrivee
          ? `${ride.adresse_depart} -> ${ride.adresse_arrivee}`
          : ride.adresse_arrivee || ride.adresse_depart || 'Course plateforme',
        csvNum(Number(ride.kilometres || 0), 1),
        ride.heures ? String(Math.round(Number(ride.heures))) : '',
        csvNum(Number(ride.ca_brut || 0)),
        csvNum(commissionPct, 1),
        csvNum(clientTotal),
        csvNum(fuelCost),
      ],
    })),
    ...privRides.map(({ ride, fuelCost }) => ({
      sortTs: new Date(ride.date_course).getTime() || 0,
      cols: [
        'Privee',
        formatDateFr(ride.date_course),
        'Course privee',
        ride.libelle || 'Client prive',
        csvNum(Number(ride.kilometres || 0), 1),
        ride.heures ? String(Math.round(Number(ride.heures))) : '',
        csvNum(Number(ride.montant_ttc || 0)),
        '0,0',
        csvNum(Number(ride.montant_ttc || 0)),
        csvNum(fuelCost),
      ],
    })),
  ].sort((a, b) => a.sortTs - b.sortTs);

  if (combinedRows.length === 0) {
    rows.push(['Aucune course enregistree sur ce mois']);
  } else {
    combinedRows.forEach((r) => rows.push(r.cols));
  }

  const csvBody = '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n');
  const filename = `comptabilite-vtc-${summary.year}-${pad2(summary.monthIndex + 1)}.csv`;
  const blob = new Blob([csvBody], { type: 'text/csv;charset=utf-8;' });
  triggerFileDownload(blob, filename);
}

// ---------- Self-contained Pure-TS WinAnsi PDF 1.4 Generator ----------

const WINANSI_SPECIAL: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85, // …
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c, // Œ
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92, // ’
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c, // œ
  0x017e: 0x9e,
  0x0178: 0x9f,
};

function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=');
}

function encodeWinAnsiPdfLiteral(raw: string): string {
  const clean = sanitizePdfText(raw);
  let out = '';
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    let byteCode = 0x3f; // '?'
    if (code >= 0x20 && code <= 0x7e) {
      byteCode = code;
    } else if (code >= 0xa0 && code <= 0xff) {
      byteCode = code;
    } else if (WINANSI_SPECIAL[code] !== undefined) {
      byteCode = WINANSI_SPECIAL[code];
    }

    if (byteCode === 0x28 || byteCode === 0x29 || byteCode === 0x5c) {
      out += '\\' + String.fromCharCode(byteCode);
    } else if (byteCode >= 0x20 && byteCode <= 0x7e) {
      out += String.fromCharCode(byteCode);
    } else {
      out += `\\${byteCode.toString(8).padStart(3, '0')}`;
    }
  }
  return `(${out})`;
}

function stringToByteArray(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function formatEurPlain(val: number): string {
  return `${formatNumber(val, 2).replace(/[\u202f\u00a0]/g, ' ')} €`;
}

function truncateText(text: string, maxChars: number): string {
  const clean = sanitizePdfText(text).trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

class SimplePdfDoc {
  private pages: string[] = [];
  private currentOps: string[] = [];
  private y = 800;

  constructor() {
    this.startPage();
  }

  private startPage() {
    this.currentOps = [];
    this.y = 804;
  }

  get currentY() {
    return this.y;
  }

  setY(nextY: number) {
    this.y = nextY;
  }

  ensureSpace(neededPt: number, onNewPageHeader?: () => void) {
    if (this.y - neededPt < 48) {
      this.pages.push(this.currentOps.join('\n'));
      this.startPage();
      if (onNewPageHeader) onNewPageHeader();
    }
  }

  fillRect(x: number, yBottom: number, w: number, h: number, r: number, g: number, b: number) {
    this.currentOps.push(
      `q ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(1)} ${yBottom.toFixed(
        1
      )} ${w.toFixed(1)} ${h.toFixed(1)} re f Q`
    );
  }

  strokeRect(x: number, yBottom: number, w: number, h: number, r: number, g: number, b: number) {
    this.currentOps.push(
      `q ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG 0.6 w ${x.toFixed(1)} ${yBottom.toFixed(
        1
      )} ${w.toFixed(1)} ${h.toFixed(1)} re S Q`
    );
  }

  hLine(x1: number, x2: number, y: number, r = 0.85, g = 0.88, b = 0.92) {
    this.currentOps.push(
      `q ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG 0.6 w ${x1.toFixed(1)} ${y.toFixed(
        1
      )} m ${x2.toFixed(1)} ${y.toFixed(1)} l S Q`
    );
  }

  text(
    str: string,
    x: number,
    y: number,
    opts?: {
      size?: number;
      bold?: boolean;
      color?: [number, number, number];
      alignRight?: boolean;
    }
  ) {
    const size = opts?.size ?? 9.5;
    const font = opts?.bold ? '/F2' : '/F1';
    const [r, g, b] = opts?.color ?? [0.1, 0.14, 0.22];
    const clean = sanitizePdfText(str);
    let drawX = x;
    if (opts?.alignRight) {
      // Approximate Helvetica glyph width (~0.52 * fontSize avg, digits/spaces slightly narrower)
      const approxWidth = clean.length * size * 0.51;
      drawX = Math.max(36, x - approxWidth);
    }
    this.currentOps.push(
      `BT ${font} ${size.toFixed(1)} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(
        3
      )} rg 1 0 0 1 ${drawX.toFixed(1)} ${y.toFixed(1)} Tm ${encodeWinAnsiPdfLiteral(clean)} Tj ET`
    );
  }

  finalizeBytes(): Uint8Array {
    this.pages.push(this.currentOps.join('\n'));
    const totalPages = this.pages.length;

    // Add page footer to each page
    const finalStreams = this.pages.map((ops, idx) => {
      const footer = [
        `q 0.850 0.880 0.920 RG 0.5 w 36.0 34.0 m 559.0 34.0 l S Q`,
        `BT /F1 8.0 Tf 0.420 0.470 0.550 rg 1 0 0 1 36.0 21.0 Tm ${encodeWinAnsiPdfLiteral(
          'Document genere par VTC-Profit Live — Recapitulatif de gestion comptable'
        )} Tj ET`,
        `BT /F1 8.0 Tf 0.420 0.470 0.550 rg 1 0 0 1 505.0 21.0 Tm ${encodeWinAnsiPdfLiteral(
          `Page ${idx + 1} / ${totalPages}`
        )} Tj ET`,
      ].join('\n');
      return `${ops}\n${footer}`;
    });

    // PDF object layout:
    // 1: Catalog
    // 2: Pages
    // 3: Font F1 (Helvetica)
    // 4: Font F2 (Helvetica-Bold)
    // For each page i (0..totalPages-1):
    //   5 + 2*i: Page object
    //   6 + 2*i: Content stream object
    const objects: string[] = [];
    const pageObjNums: number[] = [];

    for (let i = 0; i < totalPages; i += 1) {
      pageObjNums.push(5 + i * 2);
    }

    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objects.push(
      `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums
        .map((n) => `${n} 0 R`)
        .join(' ')}] /Count ${totalPages} >>\nendobj\n`
    );
    objects.push(
      '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n'
    );
    objects.push(
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n'
    );

    for (let i = 0; i < totalPages; i += 1) {
      const pageId = 5 + i * 2;
      const contentId = 6 + i * 2;
      const stream = finalStreams[i];
      objects.push(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      );
      objects.push(
        `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
      );
    }

    let pdfStr = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(pdfStr.length);
      pdfStr += obj;
    }

    const xrefStart = pdfStr.length;
    pdfStr += `xref\n0 ${objects.length + 1}\n`;
    pdfStr += '0000000000 65535 f \n';
    for (let i = 1; i <= objects.length; i += 1) {
      pdfStr += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    return stringToByteArray(pdfStr);
  }
}

export function downloadMonthlyAccountingPdf(data: MonthlyExportData) {
  const { summary, platRides, privRides, fixedCharges, ponctuelles } = data;
  const doc = new SimplePdfDoc();
  const isTva = summary.settings.tvaApplicable !== false;

  const drawTopBanner = (continued = false) => {
    doc.fillRect(0, 762, 595, 80, 0.043, 0.071, 0.129); // #0B1221
    doc.fillRect(0, 762, 595, 4, 0.063, 0.725, 0.506); // #10B981 emerald bar
    doc.text(
      continued
        ? 'VTC-PROFIT LIVE — DETAIL COMPTABLE (SUITE)'
        : 'VTC-PROFIT LIVE — RECAPITULATIF COMPTABLE MENSUEL',
      36,
      812,
      { size: 13.5, bold: true, color: [1, 1, 1] }
    );
    doc.text(
      `Periode : ${summary.monthLabel.toUpperCase()}  |  Statut : ${summary.settings.statutFiscal}${
        summary.settings.acre ? ' (ACRE)' : ''
      }  |  TVA 10% : ${isTva ? 'Activee' : 'OFF'}`,
      36,
      792,
      { size: 9, color: [0.78, 0.84, 0.92] }
    );
    doc.text(
      `Chauffeur : ${truncateText(summary.driverEmail || 'Compte chauffeur', 48)}  |  Edite le ${new Date().toLocaleDateString('fr-FR')}`,
      36,
      776,
      { size: 8.5, color: [0.58, 0.66, 0.78] }
    );
    doc.setY(742);
  };

  drawTopBanner(false);

  // Two-column summary cards
  const boxTop = doc.currentY;
  const boxH = 148;
  const boxBottom = boxTop - boxH;

  // Left card: Chiffre d'affaires & Activité
  doc.fillRect(36, boxBottom, 254, boxH, 0.97, 0.98, 0.99);
  doc.strokeRect(36, boxBottom, 254, boxH, 0.84, 0.88, 0.93);
  doc.text("CHIFFRE D'AFFAIRES & ACTIVITE", 48, boxTop - 18, {
    size: 9.5,
    bold: true,
    color: [0.05, 0.45, 0.32],
  });
  doc.hLine(48, 278, boxTop - 24);

  const leftRows: Array<[string, string, boolean?]> = [
    ['CA Plateformes (percu)', formatEurPlain(summary.caPlateforme)],
    ['Total client plat. (+ comm.)', formatEurPlain(summary.caClientPlateforme)],
    ['Commissions plateformes', formatEurPlain(summary.commissionPlateforme)],
    ['Courses Privees', formatEurPlain(summary.caPrive)],
    ['CA TOTAL PERCU', formatEurPlain(summary.caTotal), true],
    ['Activite', `${summary.nbCourses} courses / ${formatNumber(summary.kmMois, 0)} km / ${summary.joursTravailles} j`],
  ];
  leftRows.forEach(([label, val, bold], idx) => {
    const ry = boxTop - 40 - idx * 18;
    doc.text(label, 48, ry, { size: 8.5, bold: Boolean(bold) });
    doc.text(val, 276, ry, { size: 8.5, bold: Boolean(bold), alignRight: true });
  });

  // Right card: Charges, TVA & Marge nette
  doc.fillRect(305, boxBottom, 254, boxH, 0.97, 0.98, 0.99);
  doc.strokeRect(305, boxBottom, 254, boxH, 0.84, 0.88, 0.93);
  doc.text('CHARGES, TVA & MARGE NETTE', 317, boxTop - 18, {
    size: 9.5,
    bold: true,
    color: [0.05, 0.38, 0.55],
  });
  doc.hLine(317, 547, boxTop - 24);

  const rightRows: Array<[string, string, boolean?]> = [
    ['Carburant estime', formatEurPlain(summary.coutCarburant)],
    ['Frais fixes actifs', formatEurPlain(summary.totalFixes)],
    ['Depenses ponctuelles', formatEurPlain(summary.totalPonctuelles)],
    [`TVA a reverser ${isTva ? '(10%)' : '(OFF)'}`, formatEurPlain(summary.tvaAReverser)],
    ['Total des charges', formatEurPlain(summary.totalCharges)],
    ['MARGE NETTE FINALE', formatEurPlain(summary.margeNette), true],
  ];
  rightRows.forEach(([label, val, bold], idx) => {
    const ry = boxTop - 40 - idx * 18;
    const col: [number, number, number] = bold
      ? summary.margeNette >= 0
        ? [0.03, 0.55, 0.36]
        : [0.78, 0.16, 0.16]
      : [0.1, 0.14, 0.22];
    doc.text(label, 317, ry, { size: 8.5, bold: Boolean(bold), color: col });
    doc.text(val, 545, ry, { size: 8.5, bold: Boolean(bold), color: col, alignRight: true });
  });

  doc.setY(boxBottom - 16);

  // Remuneration & URSSAF strip
  doc.fillRect(36, doc.currentY - 46, 523, 46, 0.94, 0.97, 0.96);
  doc.strokeRect(36, doc.currentY - 46, 523, 46, 0.72, 0.87, 0.8);
  doc.text('REMUNERATION & COTISATIONS ESTIMEES', 48, doc.currentY - 15, {
    size: 9,
    bold: true,
    color: [0.04, 0.42, 0.3],
  });
  doc.text(
    `Salaire souhaite : ${formatEurPlain(summary.salaireSouhaite)}   |   URSSAF (${formatNumber(
      summary.settings.tauxCotisationSociete,
      1
    )}%) : ${formatEurPlain(summary.urssafEstimee)}   |   Reste apres URSSAF : ${formatEurPlain(
      summary.resteApresUrssaf
    )}`,
    48,
    doc.currentY - 33,
    { size: 8.5, bold: true }
  );
  doc.setY(doc.currentY - 64);

  // Weekly breakdown
  doc.text('REPARTITION HEBDOMADAIRE', 36, doc.currentY, { size: 10, bold: true });
  doc.setY(doc.currentY - 6);
  doc.hLine(36, 559, doc.currentY);
  doc.setY(doc.currentY - 14);

  doc.text('Semaine', 36, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54] });
  doc.text('Periode', 120, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54] });
  doc.text('Courses', 310, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54], alignRight: true });
  doc.text('Distance', 415, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54], alignRight: true });
  doc.text('CA percu', 555, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54], alignRight: true });
  doc.setY(doc.currentY - 14);

  let totalWeekCourses = 0;
  let totalWeekKm = 0;
  let totalWeekCa = 0;

  summary.weeklyCa.forEach((w) => {
    totalWeekCourses += w.nb_courses;
    totalWeekKm += w.km_semaine;
    totalWeekCa += w.ca_semaine;
    doc.text(w.label, 36, doc.currentY, { size: 8.5 });
    doc.text(w.rangeLabel, 120, doc.currentY, { size: 8.5 });
    doc.text(String(w.nb_courses), 310, doc.currentY, { size: 8.5, alignRight: true });
    doc.text(`${formatNumber(w.km_semaine, 1)} km`, 415, doc.currentY, { size: 8.5, alignRight: true });
    doc.text(formatEurPlain(w.ca_semaine), 555, doc.currentY, { size: 8.5, bold: true, alignRight: true });
    doc.setY(doc.currentY - 13);
  });

  // Total row - Weekly breakdown
  doc.setY(doc.currentY - 3);
  doc.fillRect(36, doc.currentY - 4, 523, 16, 0.93, 0.96, 0.95);
  doc.hLine(36, 559, doc.currentY + 12, 0.65, 0.78, 0.74);
  doc.text('TOTAL MOIS', 36, doc.currentY + 1, { size: 8.5, bold: true, color: [0.04, 0.38, 0.28] });
  doc.text(summary.monthLabel, 120, doc.currentY + 1, { size: 8, color: [0.3, 0.38, 0.44] });
  doc.text(String(totalWeekCourses), 310, doc.currentY + 1, { size: 8.5, bold: true, alignRight: true });
  doc.text(`${formatNumber(totalWeekKm, 1)} km`, 415, doc.currentY + 1, { size: 8.5, bold: true, alignRight: true });
  doc.text(formatEurPlain(totalWeekCa), 555, doc.currentY + 1, {
    size: 8.5,
    bold: true,
    color: [0.03, 0.5, 0.34],
    alignRight: true,
  });
  doc.setY(doc.currentY - 18);

  doc.setY(doc.currentY - 8);

  // Charges tables (Fixes + Ponctuelles)
  doc.ensureSpace(70, () => drawTopBanner(true));
  doc.text('DETAIL DES CHARGES DU MOIS', 36, doc.currentY, { size: 10, bold: true });
  doc.setY(doc.currentY - 6);
  doc.hLine(36, 559, doc.currentY);
  doc.setY(doc.currentY - 14);

  const totalFixesPdf = fixedCharges.reduce((acc, item) => acc + Number(item.active.montant || 0), 0);
  const totalPonctuellesPdf = ponctuelles.reduce((acc, d) => acc + Number(d.montant || 0), 0);
  const totalFixesEtPonctuelles = totalFixesPdf + totalPonctuellesPdf;

  if (fixedCharges.length === 0 && ponctuelles.length === 0) {
    doc.text('Aucun frais fixe ni depense ponctuelle enregistres ce mois.', 36, doc.currentY, {
      size: 8.5,
      color: [0.45, 0.5, 0.58],
    });
    doc.setY(doc.currentY - 16);
  } else {
    fixedCharges.forEach((item) => {
      doc.ensureSpace(20, () => drawTopBanner(true));
      doc.text(
        `[Fixe${item.isInherited ? ' reconduit' : ''}] ${truncateText(item.active.nom, 52)}`,
        36,
        doc.currentY,
        { size: 8.5 }
      );
      doc.text(formatDateFr(item.active.date_charge), 415, doc.currentY, {
        size: 8.5,
        alignRight: true,
      });
      doc.text(formatEurPlain(Number(item.active.montant || 0)), 555, doc.currentY, {
        size: 8.5,
        bold: true,
        alignRight: true,
      });
      doc.setY(doc.currentY - 13);
    });

    ponctuelles.forEach((d) => {
      doc.ensureSpace(20, () => drawTopBanner(true));
      doc.text(`[Ponctuelle] ${truncateText(d.libelle, 52)}`, 36, doc.currentY, { size: 8.5 });
      doc.text(formatDateFr(d.date_depense), 415, doc.currentY, {
        size: 8.5,
        alignRight: true,
      });
      doc.text(formatEurPlain(Number(d.montant || 0)), 555, doc.currentY, {
        size: 8.5,
        bold: true,
        alignRight: true,
      });
      doc.setY(doc.currentY - 13);
    });
  }

  // Totals for charges table (reconciling with summary box)
  doc.setY(doc.currentY - 3);
  doc.ensureSpace(44, () => drawTopBanner(true));
  doc.fillRect(36, doc.currentY - 4, 523, 16, 0.94, 0.96, 0.99);
  doc.hLine(36, 559, doc.currentY + 12, 0.72, 0.78, 0.86);
  doc.text('SOUS-TOTAL FIXES & PONCTUELLES', 36, doc.currentY + 1, {
    size: 8.2,
    bold: true,
    color: [0.15, 0.25, 0.4],
  });
  doc.text(
    `Fixes ${formatEurPlain(totalFixesPdf)} + Ponct. ${formatEurPlain(totalPonctuellesPdf)}`,
    415,
    doc.currentY + 1,
    { size: 7.5, color: [0.35, 0.42, 0.52], alignRight: true }
  );
  doc.text(formatEurPlain(totalFixesEtPonctuelles), 555, doc.currentY + 1, {
    size: 8.5,
    bold: true,
    color: [0.1, 0.14, 0.22],
    alignRight: true,
  });
  doc.setY(doc.currentY - 18);

  doc.fillRect(36, doc.currentY - 4, 523, 16, 0.93, 0.96, 0.98);
  doc.text('TOTAL GENERAL CHARGES (incl. carburant & TVA)', 36, doc.currentY + 1, {
    size: 8.2,
    bold: true,
    color: [0.05, 0.34, 0.5],
  });
  doc.text(
    `Carb. ${formatEurPlain(summary.coutCarburant)} + TVA ${formatEurPlain(summary.tvaAReverser)}`,
    415,
    doc.currentY + 1,
    { size: 7.5, color: [0.35, 0.42, 0.52], alignRight: true }
  );
  doc.text(formatEurPlain(summary.totalCharges), 555, doc.currentY + 1, {
    size: 8.5,
    bold: true,
    color: [0.05, 0.34, 0.5],
    alignRight: true,
  });
  doc.setY(doc.currentY - 24);

  // Courses table
  const allRidesForPdf = [
    ...platRides.map(({ ride }) => ({
      sortTs: new Date(ride.date_course).getTime() || 0,
      date: formatDateFr(ride.date_course),
      plat: ride.plateforme || 'Plateforme',
      trajet:
        ride.adresse_depart && ride.adresse_arrivee
          ? `${ride.adresse_depart} -> ${ride.adresse_arrivee}`
          : ride.adresse_arrivee || ride.adresse_depart || 'Course plateforme',
      km: Number(ride.kilometres || 0),
      amount: Number(ride.ca_brut || 0),
    })),
    ...privRides.map(({ ride }) => ({
      sortTs: new Date(ride.date_course).getTime() || 0,
      date: formatDateFr(ride.date_course),
      plat: 'Privee',
      trajet: ride.libelle || 'Client prive',
      km: Number(ride.kilometres || 0),
      amount: Number(ride.montant_ttc || 0),
    })),
  ].sort((a, b) => a.sortTs - b.sortTs);

  const drawCoursesHeader = () => {
    doc.text(`JOURNAL DES COURSES (${allRidesForPdf.length})`, 36, doc.currentY, {
      size: 10,
      bold: true,
    });
    doc.setY(doc.currentY - 6);
    doc.hLine(36, 559, doc.currentY);
    doc.setY(doc.currentY - 13);
    doc.text('Date', 36, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54] });
    doc.text('Source', 105, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54] });
    doc.text('Trajet / Libelle', 180, doc.currentY, {
      size: 8,
      bold: true,
      color: [0.4, 0.46, 0.54],
    });
    doc.text('Km', 470, doc.currentY, { size: 8, bold: true, color: [0.4, 0.46, 0.54], alignRight: true });
    doc.text('Percu', 555, doc.currentY, {
      size: 8,
      bold: true,
      color: [0.4, 0.46, 0.54],
      alignRight: true,
    });
    doc.setY(doc.currentY - 13);
  };

  doc.ensureSpace(50, () => drawTopBanner(true));
  drawCoursesHeader();

  if (allRidesForPdf.length === 0) {
    doc.text('Aucune course enregistree sur cette periode.', 36, doc.currentY, {
      size: 8.5,
      color: [0.45, 0.5, 0.58],
    });
    doc.setY(doc.currentY - 14);
  } else {
    let totalRidesKm = 0;
    let totalRidesAmount = 0;
    allRidesForPdf.forEach((row) => {
      totalRidesKm += row.km;
      totalRidesAmount += row.amount;
      doc.ensureSpace(18, () => {
        drawTopBanner(true);
        drawCoursesHeader();
      });
      doc.text(row.date, 36, doc.currentY, { size: 8.2 });
      doc.text(truncateText(row.plat, 13), 105, doc.currentY, { size: 8.2 });
      doc.text(truncateText(row.trajet, 46), 180, doc.currentY, { size: 8.2 });
      doc.text(`${formatNumber(row.km, 1)}`, 470, doc.currentY, { size: 8.2, alignRight: true });
      doc.text(formatEurPlain(row.amount), 555, doc.currentY, {
        size: 8.2,
        bold: true,
        alignRight: true,
      });
      doc.setY(doc.currentY - 12.5);
    });

    // Total row - Rides journal
    doc.setY(doc.currentY - 3);
    doc.ensureSpace(24, () => drawTopBanner(true));
    doc.fillRect(36, doc.currentY - 4, 523, 17, 0.93, 0.96, 0.95);
    doc.hLine(36, 559, doc.currentY + 13, 0.65, 0.78, 0.74);
    doc.text(
      `TOTAL JOURNAL (${allRidesForPdf.length} course${allRidesForPdf.length > 1 ? 's' : ''})`,
      36,
      doc.currentY + 1.5,
      { size: 8.5, bold: true, color: [0.04, 0.38, 0.28] }
    );
    doc.text(
      `Plat. ${platRides.length}  |  Priv. ${privRides.length}`,
      250,
      doc.currentY + 1.5,
      { size: 8, color: [0.3, 0.38, 0.44] }
    );
    doc.text(`${formatNumber(totalRidesKm, 1)} km`, 470, doc.currentY + 1.5, {
      size: 8.5,
      bold: true,
      alignRight: true,
    });
    doc.text(formatEurPlain(totalRidesAmount), 555, doc.currentY + 1.5, {
      size: 8.5,
      bold: true,
      color: [0.03, 0.5, 0.34],
      alignRight: true,
    });
    doc.setY(doc.currentY - 22);
  }

  const bytes = doc.finalizeBytes();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([buffer], { type: 'application/pdf' });
  const filename = `recap-comptable-vtc-${summary.year}-${pad2(summary.monthIndex + 1)}.pdf`;
  triggerFileDownload(blob, filename);
}
