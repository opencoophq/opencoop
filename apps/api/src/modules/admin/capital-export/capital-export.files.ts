import type { RegisterEntryType } from '@opencoop/database';
import * as ExcelJS from 'exceljs';
import { generateCsv } from '../csv';
import type {
  CapitalExportClassLine,
  CapitalMeasures,
  RegisterCapitalStatement,
} from './capital-export.types';

/**
 * Accountant files of the register capital statement: CSV (one sheet per file) and
 * XLSX (movements + summary). Rows carry member numbers, never names or emails.
 */

export type CapitalExportLocale = 'nl' | 'fr' | 'de' | 'en';
export type CapitalExportSheet = 'movements' | 'summary';

interface Labels {
  sheets: Record<CapitalExportSheet, string>;
  columns: {
    date: string;
    sequenceNumber: string;
    memberRef: string;
    shareClass: string;
    type: string;
    shares: string;
    subscribed: string;
    paidIn: string;
    repaid: string;
    counterpartyRef: string;
    correctsSequenceNumber: string;
  };
  types: Record<RegisterEntryType, string>;
  summary: {
    coop: string;
    period: string;
    dateRule: string;
    dateRuleText: string;
    cutoff: string;
    generatedAt: string;
    measure: string;
    opening: string;
    mutations: string;
    expectedClosing: string;
    closing: string;
    difference: string;
    total: string;
    unpaid: string;
    status: string;
    reconciled: string;
    notReconciled: string;
    byType: string;
    rows: string;
  };
}

const LABELS: Record<CapitalExportLocale, Labels> = {
  nl: {
    sheets: { movements: 'Mutaties', summary: 'Samenvatting' },
    columns: {
      date: 'Datum',
      sequenceNumber: 'Registernr.',
      memberRef: 'Lidnummer',
      shareClass: 'Klasse',
      type: 'Soort',
      shares: 'Aandelen',
      subscribed: 'Onderschreven kapitaal',
      paidIn: 'Gestort kapitaal',
      repaid: 'Terugbetaald',
      counterpartyRef: 'Lidnummer tegenpartij',
      correctsSequenceNumber: 'Corrigeert registernr.',
    },
    types: {
      ISSUE: 'Uitgifte',
      PAYMENT: 'Storting',
      TRANSFER: 'Overdracht',
      WITHDRAWAL: 'Uittreding',
      EXCLUSION: 'Uitsluiting',
      REPAYMENT: 'Terugbetaling',
      CORRECTION: 'Correctie',
    },
    summary: {
      coop: 'Coöperatie',
      period: 'Periode',
      dateRule: 'Datumregel',
      dateRuleText:
        'Elk bedrag is gedateerd op de ingangsdatum in het register: onderschreven kapitaal op de registratiedatum, gestort kapitaal op de bankdatum van de betaling, overdrachten en uittredingen op de datum van de verrichting.',
      cutoff: 'Register tot en met nr.',
      generatedAt: 'Aangemaakt op',
      measure: 'Grootheid',
      opening: 'Begin',
      mutations: 'Mutaties',
      expectedClosing: 'Verwacht einde',
      closing: 'Einde (register)',
      difference: 'Verschil',
      total: 'Totaal',
      unpaid: 'Niet gestort',
      status: 'Status',
      reconciled: 'Sluitend',
      notReconciled: 'VERSCHIL — controleer de klassen met een verschil dat niet nul is',
      byType: 'Totalen per soort',
      rows: 'Regels',
    },
  },
  fr: {
    sheets: { movements: 'Mouvements', summary: 'Résumé' },
    columns: {
      date: 'Date',
      sequenceNumber: 'N° registre',
      memberRef: 'N° de membre',
      shareClass: 'Classe',
      type: 'Type',
      shares: 'Parts',
      subscribed: 'Capital souscrit',
      paidIn: 'Capital libéré',
      repaid: 'Remboursé',
      counterpartyRef: 'N° de membre contrepartie',
      correctsSequenceNumber: 'Corrige n° registre',
    },
    types: {
      ISSUE: 'Émission',
      PAYMENT: 'Libération',
      TRANSFER: 'Cession',
      WITHDRAWAL: 'Démission',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Remboursement',
      CORRECTION: 'Correction',
    },
    summary: {
      coop: 'Coopérative',
      period: 'Période',
      dateRule: 'Règle de date',
      dateRuleText:
        "Chaque montant est daté à la date d'effet du registre : capital souscrit à la date d'inscription, capital libéré à la date bancaire du paiement, cessions et démissions à la date de l'opération.",
      cutoff: "Registre jusqu'au n°",
      generatedAt: 'Généré le',
      measure: 'Mesure',
      opening: 'Ouverture',
      mutations: 'Mouvements',
      expectedClosing: 'Clôture attendue',
      closing: 'Clôture (registre)',
      difference: 'Écart',
      total: 'Total',
      unpaid: 'Non libéré',
      status: 'Statut',
      reconciled: 'Concordant',
      notReconciled: "ÉCART — vérifiez les classes dont l'écart n'est pas nul",
      byType: 'Totaux par type',
      rows: 'Lignes',
    },
  },
  de: {
    sheets: { movements: 'Bewegungen', summary: 'Zusammenfassung' },
    columns: {
      date: 'Datum',
      sequenceNumber: 'Register-Nr.',
      memberRef: 'Mitgliedsnr.',
      shareClass: 'Klasse',
      type: 'Art',
      shares: 'Anteile',
      subscribed: 'Gezeichnetes Kapital',
      paidIn: 'Eingezahltes Kapital',
      repaid: 'Zurückgezahlt',
      counterpartyRef: 'Mitgliedsnr. Gegenpartei',
      correctsSequenceNumber: 'Korrigiert Register-Nr.',
    },
    types: {
      ISSUE: 'Ausgabe',
      PAYMENT: 'Einzahlung',
      TRANSFER: 'Übertragung',
      WITHDRAWAL: 'Austritt',
      EXCLUSION: 'Ausschluss',
      REPAYMENT: 'Rückzahlung',
      CORRECTION: 'Korrektur',
    },
    summary: {
      coop: 'Genossenschaft',
      period: 'Zeitraum',
      dateRule: 'Datumsregel',
      dateRuleText:
        'Jeder Betrag ist auf das Wirksamkeitsdatum im Register datiert: gezeichnetes Kapital auf das Zeichnungsdatum, eingezahltes Kapital auf das Bankdatum der Zahlung, Übertragungen und Austritte auf das Datum des Vorgangs.',
      cutoff: 'Register bis Nr.',
      generatedAt: 'Erstellt am',
      measure: 'Größe',
      opening: 'Anfang',
      mutations: 'Bewegungen',
      expectedClosing: 'Erwartetes Ende',
      closing: 'Ende (Register)',
      difference: 'Differenz',
      total: 'Gesamt',
      unpaid: 'Nicht eingezahlt',
      status: 'Status',
      reconciled: 'Abgestimmt',
      notReconciled: 'DIFFERENZ — prüfen Sie die Klassen mit einer Differenz ungleich null',
      byType: 'Summen nach Art',
      rows: 'Zeilen',
    },
  },
  en: {
    sheets: { movements: 'Movements', summary: 'Summary' },
    columns: {
      date: 'Date',
      sequenceNumber: 'Register no.',
      memberRef: 'Member ref',
      shareClass: 'Class',
      type: 'Type',
      shares: 'Shares',
      subscribed: 'Subscribed',
      paidIn: 'Paid-in',
      repaid: 'Repaid',
      counterpartyRef: 'Counterparty ref',
      correctsSequenceNumber: 'Corrects register no.',
    },
    types: {
      ISSUE: 'Issue',
      PAYMENT: 'Payment',
      TRANSFER: 'Transfer',
      WITHDRAWAL: 'Withdrawal',
      EXCLUSION: 'Exclusion',
      REPAYMENT: 'Repayment',
      CORRECTION: 'Correction',
    },
    summary: {
      coop: 'Cooperative',
      period: 'Period',
      dateRule: 'Date rule',
      dateRuleText:
        'Every amount is dated by the register effective date: subscribed capital on the registration date, paid-in capital on the bank date of the payment, transfers and withdrawals on the transaction date.',
      cutoff: 'Register up to no.',
      generatedAt: 'Generated at',
      measure: 'Measure',
      opening: 'Opening',
      mutations: 'Mutations',
      expectedClosing: 'Expected closing',
      closing: 'Closing (register)',
      difference: 'Difference',
      total: 'Total',
      unpaid: 'Unpaid',
      status: 'Status',
      reconciled: 'Reconciled',
      notReconciled: 'DIFFERENCE — check the classes with a non-zero difference',
      byType: 'Totals by type',
      rows: 'Rows',
    },
  },
};

/** nl, fr, de or en from a locale like "fr-BE"; anything else is nl. */
export function capitalExportLocale(locale?: string | null): CapitalExportLocale {
  const lang = (locale ?? '').slice(0, 2).toLowerCase();
  return lang === 'fr' || lang === 'de' || lang === 'en' ? lang : 'nl';
}

/** A cell: text, a whole number, money in euros, a day, or empty. */
type Cell = string | number | { money: number | null } | { day: string } | null;
interface TableRow {
  cells: Cell[];
  bold?: boolean;
}

const money = (value: number | null): Cell => ({ money: value });

function movementRows(statement: RegisterCapitalStatement, l: Labels): TableRow[] {
  const c = l.columns;
  const header: TableRow = {
    bold: true,
    cells: [
      c.date,
      c.sequenceNumber,
      c.memberRef,
      c.shareClass,
      c.type,
      c.shares,
      c.subscribed,
      c.paidIn,
      c.repaid,
      c.counterpartyRef,
      c.correctsSequenceNumber,
    ],
  };
  return [
    header,
    ...statement.rows.map((r) => ({
      cells: [
        { day: r.date },
        r.sequenceNumber,
        r.memberRef,
        r.shareClassCode,
        l.types[r.entryType] ?? r.entryType,
        r.shares,
        money(r.subscribed),
        money(r.paidIn),
        money(r.repaid),
        r.counterpartyMemberRef,
        r.correctsSequenceNumber,
      ],
    })),
  ];
}

function summaryRows(
  statement: RegisterCapitalStatement,
  l: Labels,
  coopName: string | undefined,
): TableRow[] {
  const s = l.summary;
  const c = l.columns;
  const rows: TableRow[] = [];
  if (coopName !== undefined) rows.push({ cells: [s.coop, coopName] });
  rows.push(
    { cells: [s.period, `${statement.from} – ${statement.to}`] },
    { cells: [s.dateRule, s.dateRuleText] },
    { cells: [s.cutoff, statement.lastSequenceNumber] },
    { cells: [s.generatedAt, statement.generatedAt] },
    { cells: [] },
    {
      bold: true,
      cells: [
        c.shareClass,
        s.measure,
        s.opening,
        s.mutations,
        s.expectedClosing,
        s.closing,
        s.difference,
      ],
    },
  );

  const unpaid = (m: CapitalMeasures) =>
    (Math.round(m.subscribed * 100) - Math.round(m.paidIn * 100)) / 100;
  const stages = (
    line: Omit<CapitalExportClassLine, 'shareClassId' | 'shareClassCode' | 'shareClassName'>,
  ) => [line.opening, line.mutations, line.expectedClosing, line.closing, line.difference];
  const classBlock = (
    name: string,
    line: Omit<CapitalExportClassLine, 'shareClassId' | 'shareClassCode' | 'shareClassName'>,
    bold = false,
  ): TableRow[] => [
    { bold, cells: [name, c.shares, ...stages(line).map((m) => m.shares)] },
    { bold, cells: [name, c.subscribed, ...stages(line).map((m) => money(m.subscribed))] },
    { bold, cells: [name, c.paidIn, ...stages(line).map((m) => money(m.paidIn))] },
    { bold, cells: [name, s.unpaid, ...stages(line).map((m) => money(unpaid(m)))] },
  ];

  for (const cls of statement.classes) {
    const name = cls.shareClassName
      ? `${cls.shareClassCode} ${cls.shareClassName}`
      : cls.shareClassCode;
    rows.push(...classBlock(name || cls.shareClassId, cls));
  }
  rows.push(...classBlock(s.total, statement.total, true));

  rows.push(
    { cells: [] },
    { bold: true, cells: [s.status, statement.reconciled ? s.reconciled : s.notReconciled] },
    { cells: [] },
    { bold: true, cells: [s.byType] },
    {
      bold: true,
      cells: [c.type, s.rows, c.shares, c.subscribed, c.paidIn, c.repaid],
    },
    ...statement.byType.map((t) => ({
      cells: [
        l.types[t.entryType] ?? t.entryType,
        t.rows,
        t.shares,
        money(t.subscribed),
        money(t.paidIn),
        money(t.repaid),
      ] as Cell[],
    })),
  );
  return rows;
}

/**
 * Excel and LibreOffice run a CSV cell that starts with = + - @ (or a tab or carriage
 * return) as a formula. Class codes, class names and the coop name are free text, so
 * such a cell gets a leading quote. Numbers and money are typed cells and stay as they
 * are. XLSX needs nothing: its text cells are stored as text.
 */
const csvSafeText = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

function csvText(cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell === 'string') return csvSafeText(cell);
  if (typeof cell === 'number') return String(cell);
  if ('day' in cell) return cell.day;
  return cell.money === null ? '' : cell.money.toFixed(2);
}

/** One sheet as CSV: money with 2 decimals and a dot, every line as wide as the widest. */
export function toCsv(
  statement: RegisterCapitalStatement,
  locale: string | undefined,
  sheet: CapitalExportSheet,
  coopName?: string,
): string {
  const l = LABELS[capitalExportLocale(locale)];
  const rows =
    sheet === 'summary' ? summaryRows(statement, l, coopName) : movementRows(statement, l);
  const width = Math.max(...rows.map((r) => r.cells.length));
  const lines = rows.map((r) => {
    const text = r.cells.map(csvText);
    while (text.length < width) text.push('');
    return text;
  });
  return generateCsv(lines[0], lines.slice(1));
}

const MONEY_FORMAT = '#,##0.00';
const DAY_FORMAT = 'yyyy-mm-dd';

function writeSheet(sheet: ExcelJS.Worksheet, rows: TableRow[]): void {
  rows.forEach((row, index) => {
    const excelRow = sheet.getRow(index + 1);
    row.cells.forEach((cell, col) => {
      const target = excelRow.getCell(col + 1);
      if (cell === null) return;
      if (typeof cell === 'string' || typeof cell === 'number') {
        target.value = cell;
      } else if ('day' in cell) {
        target.value = new Date(`${cell.day}T00:00:00.000Z`);
        target.numFmt = DAY_FORMAT;
      } else if (cell.money !== null) {
        target.value = cell.money;
        target.numFmt = MONEY_FORMAT;
      }
    });
    if (row.bold) excelRow.font = { bold: true };
    excelRow.commit();
  });
}

/** Workbook with sheet 1 movements and sheet 2 summary. */
export async function toXlsx(
  statement: RegisterCapitalStatement,
  meta: { coopName: string; locale?: string },
): Promise<Buffer> {
  const l = LABELS[capitalExportLocale(meta.locale)];
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date(statement.generatedAt);

  const movements = workbook.addWorksheet(l.sheets.movements, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  writeSheet(movements, movementRows(statement, l));
  movements.columns.forEach((column, i) => {
    column.width = i === 0 ? 12 : 16;
  });

  const summary = workbook.addWorksheet(l.sheets.summary);
  writeSheet(summary, summaryRows(statement, l, meta.coopName));
  summary.columns.forEach((column, i) => {
    column.width = i === 0 ? 24 : 18;
  });

  const data = await workbook.xlsx.writeBuffer();
  return Buffer.from(data as ArrayBuffer);
}
