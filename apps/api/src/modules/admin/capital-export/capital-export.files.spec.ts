import * as ExcelJS from 'exceljs';
import { parseRegisterDay } from '../../register/register-dates';
import { buildStatement, type ExportEntry } from './capital-export.calc';
import { capitalExportLocale, toCsv, toXlsx } from './capital-export.files';

const d = parseRegisterDay;

const base = {
  counterpartyShareholderId: null,
  shareClassId: 'cls-a',
  quantity: 0,
  amount: 0,
  paidInAmount: 0,
  pricePerShare: null,
  transferReason: null,
  correctsEntryId: null,
} as const;

const ENTRIES: ExportEntry[] = [
  {
    ...base,
    id: 'e1',
    sequenceNumber: 1,
    entryType: 'ISSUE',
    effectiveDate: d('2024-02-01'),
    shareholderId: 'sh-1',
    quantity: 10,
    amount: 1000.5,
    pricePerShare: null,
  },
  {
    ...base,
    id: 'e2',
    sequenceNumber: 2,
    entryType: 'PAYMENT',
    effectiveDate: d('2024-02-03'),
    shareholderId: 'sh-1',
    amount: 1000.5,
  },
  {
    ...base,
    id: 'e3',
    sequenceNumber: 3,
    entryType: 'TRANSFER',
    effectiveDate: d('2024-03-01'),
    shareholderId: 'sh-1',
    counterpartyShareholderId: 'sh-2',
    quantity: 2,
    amount: 200.1,
    paidInAmount: 200.1,
    transferReason: 'SALE',
  },
];

function statement(reconciled: boolean) {
  return buildStatement({
    from: '2024-01-01',
    to: '2024-12-31',
    lastSequenceNumber: 3,
    entries: ENTRIES,
    opening: new Map(),
    closing: new Map([
      ['cls-a', { shares: 10, subscribed: 1000.5, paidIn: reconciled ? 1000.5 : 1000 }],
    ]),
    classes: [{ id: 'cls-a', code: 'A', name: 'Gewoon, "klasse"' }],
    memberRefs: new Map([
      ['sh-1', '17'],
      ['sh-2', '18'],
    ]),
    generatedAt: new Date('2026-11-29T10:00:00Z'),
  });
}

async function load(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return workbook;
}

describe('capital export files', () => {
  it('locale falls back to nl', () => {
    expect(capitalExportLocale('fr-BE')).toBe('fr');
    expect(capitalExportLocale('DE')).toBe('de');
    expect(capitalExportLocale('es')).toBe('nl');
    expect(capitalExportLocale(undefined)).toBe('nl');
  });

  it('XLSX: two sheets, localized headers, one row per movement, numeric cells', async () => {
    const nl = await load(await toXlsx(statement(true), { coopName: 'Testcoop', locale: 'nl' }));
    expect(nl.worksheets.map((s) => s.name)).toEqual(['Mutaties', 'Samenvatting']);

    const movements = nl.worksheets[0];
    expect(movements.getRow(1).getCell(1).value).toBe('Datum');
    expect(movements.getRow(1).getCell(3).value).toBe('Lidnummer');
    expect(movements.getRow(1).font?.bold).toBe(true);
    expect(movements.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(movements.actualRowCount).toBe(1 + 4);

    const issue = movements.getRow(2);
    expect(issue.getCell(1).value).toEqual(new Date('2024-02-01T00:00:00.000Z'));
    expect(issue.getCell(2).value).toBe(1);
    expect(issue.getCell(3).value).toBe('17');
    expect(issue.getCell(5).value).toBe('Uitgifte');
    expect(issue.getCell(6).value).toBe(10);
    expect(issue.getCell(7).value).toBe(1000.5);
    expect(issue.getCell(7).numFmt).toBe('#,##0.00');
    const transferor = movements.getRow(4);
    expect(transferor.getCell(6).value).toBe(-2);
    expect(transferor.getCell(8).value).toBe(-200.1);
    expect(transferor.getCell(10).value).toBe('18');

    const summary = nl.worksheets[1];
    const summaryText = summary
      .getSheetValues()
      .flatMap((row) => (Array.isArray(row) ? row : []))
      .filter((v) => typeof v === 'string');
    expect(summaryText).toEqual(expect.arrayContaining(['Testcoop', 'Sluitend', 'Totaal']));

    const fr = await load(await toXlsx(statement(true), { coopName: 'Testcoop', locale: 'fr' }));
    expect(fr.worksheets.map((s) => s.name)).toEqual(['Mouvements', 'Résumé']);
    expect(fr.worksheets[0].getRow(1).getCell(2).value).toBe('N° registre');
    expect(fr.worksheets[0].getRow(3).getCell(5).value).toBe('Libération');
  });

  it('CSV movements: localized header, dot decimals, escaped fields, no names', () => {
    const csv = toCsv(statement(true), 'en', 'movements');
    const lines = csv.split('\n');
    expect(lines[0]).toBe(
      'Date,Register no.,Member ref,Class,Type,Shares,Subscribed,Paid-in,Repaid,Counterparty ref,Corrects register no.',
    );
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe('2024-02-01,1,17,A,Issue,10,1000.50,0.00,,,');
    expect(lines[3]).toBe('2024-03-01,3,17,A,Transfer,-2,-200.10,-200.10,,18,');

    expect(toCsv(statement(true), 'fr', 'movements').split('\n')[0]).toMatch(
      /^Date,N° registre,N° de membre,Classe,/,
    );
    expect(toCsv(statement(true), undefined, 'movements').split('\n')[0]).toMatch(
      /^Datum,Registernr\.,Lidnummer,/,
    );
  });

  it('CSV summary: status line and totals', () => {
    const ok = toCsv(statement(true), 'en', 'summary', 'Testcoop');
    expect(ok.split('\n')[0]).toMatch(/^Cooperative,Testcoop,*$/);
    expect(ok).toContain('Status,Reconciled');
    // Class name with a comma and quotes is escaped.
    expect(ok).toContain('"A Gewoon, ""klasse""",Paid-in,0.00,1000.50,1000.50,1000.50,0.00');
    expect(ok).toContain('Total,Unpaid,0.00,0.00,0.00,0.00,0.00');
    expect(ok).toContain('Register up to no.,3');

    const off = toCsv(statement(false), 'nl', 'summary', 'Testcoop');
    expect(off).toContain(
      'Status,VERSCHIL — controleer de klassen met een verschil dat niet nul is',
    );
    expect(off).toContain('Totaal,Gestort kapitaal,0.00,1000.50,1000.50,1000.00,-0.50');
  });

  describe('text that a spreadsheet would run as a formula', () => {
    const risky = () =>
      buildStatement({
        from: '2024-01-01',
        to: '2024-12-31',
        lastSequenceNumber: 3,
        entries: ENTRIES,
        opening: new Map(),
        closing: new Map([['cls-a', { shares: 10, subscribed: 1000.5, paidIn: 1000.5 }]]),
        classes: [{ id: 'cls-a', code: '=1+1', name: 'x' }],
        // sh-2 has no member number: the reference falls back to the id.
        memberRefs: new Map([['sh-1', '17']]),
        generatedAt: new Date('2026-11-29T10:00:00Z'),
      });

    it('CSV: a text cell starting with = + - @ gets a leading quote; numbers stay numbers', () => {
      const lines = toCsv(risky(), 'en', 'movements').split('\n');
      expect(lines[1]).toBe("2024-02-01,1,17,'=1+1,Issue,10,1000.50,0.00,,,");
      // Negative amounts are numbers, not text: no quote.
      expect(lines[3]).toBe("2024-03-01,3,17,'=1+1,Transfer,-2,-200.10,-200.10,,sh-2,");

      const summary = toCsv(risky(), 'en', 'summary', '@coop');
      expect(summary.split('\n')[0]).toMatch(/^Cooperative,'@coop,*$/);
      expect(summary).toContain("'=1+1 x,Shares,0,10,10,10,0");
      for (const first of ['+', '-', '\t']) {
        const line = toCsv(risky(), 'en', 'summary', `${first}coop`).split('\n')[0];
        expect(line.startsWith(`Cooperative,'${first}coop`)).toBe(true);
      }
    });

    it('XLSX: such text is a text cell, never a formula', async () => {
      const workbook = await load(await toXlsx(risky(), { coopName: '=2+2', locale: 'en' }));
      const code = workbook.worksheets[0].getRow(2).getCell(4);
      expect(code.type).toBe(ExcelJS.ValueType.String);
      expect(code.value).toBe('=1+1');
      const coop = workbook.worksheets[1].getRow(1).getCell(2);
      expect(coop.type).toBe(ExcelJS.ValueType.String);
      expect(coop.value).toBe('=2+2');
    });
  });
});
