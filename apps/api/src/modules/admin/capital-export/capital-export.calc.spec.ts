import { calculateHoldings, type CalcEntry } from '../../register/holdings-calculator';
import { parseRegisterDay } from '../../register/register-dates';
import {
  buildStatement,
  entryRows,
  measuresByClass,
  type BuildStatementInput,
  type ExportEntry,
} from './capital-export.calc';
import type { CapitalMeasures } from './capital-export.types';

const d = parseRegisterDay;
let seq = 0;

function entry(fields: Partial<ExportEntry> & Pick<ExportEntry, 'entryType'>): ExportEntry {
  seq += 1;
  return {
    id: `e${seq}`,
    sequenceNumber: seq,
    effectiveDate: d('2024-01-01'),
    shareholderId: 'sh-1',
    counterpartyShareholderId: null,
    shareClassId: 'cls-a',
    quantity: 0,
    amount: 0,
    paidInAmount: 0,
    pricePerShare: null,
    transferReason: null,
    correctsEntryId: null,
    ...fields,
  };
}

const CLASSES = [
  { id: 'cls-b', code: 'B', name: 'Steun' },
  { id: 'cls-a', code: 'A', name: 'Gewoon' },
];
const MEMBER_REFS = new Map([
  ['sh-1', '1'],
  ['sh-2', '2'],
  ['sh-3', '3'],
]);

const toCalc = (e: ExportEntry): CalcEntry => ({ ...e });

/** Holdings-as-of per class, computed with the register calculator itself. */
function holdings(entries: ExportEntry[], asOf: string): Map<string, CapitalMeasures> {
  const members = calculateHoldings({
    entries: entries.map(toCalc),
    shareClasses: CLASSES.map((c) => ({ ...c, hasVotingRights: true, pricePerShare: 10 })),
    asOf: d(asOf),
    lastSequenceNumber: Number.MAX_SAFE_INTEGER,
  });
  return measuresByClass(members);
}

const dayBefore = (day: string) =>
  new Date(d(day).getTime() - 86_400_000).toISOString().slice(0, 10);

/** Statement with opening/closing from the calculator: must reconcile. */
function statement(
  entries: ExportEntry[],
  from: string,
  to: string,
  over: Partial<BuildStatementInput> = {},
) {
  const upToTo = entries.filter((e) => e.effectiveDate <= d(to));
  return buildStatement({
    from,
    to,
    lastSequenceNumber: seq,
    entries: upToTo,
    opening: holdings(entries, dayBefore(from)),
    closing: holdings(entries, to),
    classes: CLASSES,
    memberRefs: MEMBER_REFS,
    generatedAt: new Date('2026-11-29T10:00:00Z'),
    ...over,
  });
}

const classLine = (s: ReturnType<typeof statement>, code: string) =>
  s.classes.find((c) => c.shareClassCode === code)!;

describe('capital export calc', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('dates subscribed capital at ISSUE and paid-in capital at PAYMENT (date rule)', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2023-12-20'),
        quantity: 10,
        amount: 250,
        pricePerShare: 25,
      }),
      entry({ entryType: 'PAYMENT', effectiveDate: d('2024-01-05'), amount: 250 }),
    ];

    const s2024 = statement(entries, '2024-01-01', '2024-12-31');
    const a = classLine(s2024, 'A');
    expect(a.opening).toEqual({ shares: 10, subscribed: 250, paidIn: 0 });
    expect(a.mutations).toEqual({ shares: 0, subscribed: 0, paidIn: 250 });
    expect(a.closing).toEqual({ shares: 10, subscribed: 250, paidIn: 250 });
    expect(s2024.rows.map((r) => [r.date, r.entryType, r.paidIn])).toEqual([
      ['2024-01-05', 'PAYMENT', 250],
    ]);
    expect(s2024.reconciled).toBe(true);

    const s2025 = statement(entries, '2025-01-01', '2025-12-31');
    expect(classLine(s2025, 'A').opening).toEqual({ shares: 10, subscribed: 250, paidIn: 250 });
    expect(s2025.rows).toEqual([]);
    expect(s2025.reconciled).toBe(true);
  });

  it('rolling all rows equals calculateHoldings per member and class', () => {
    const issue1 = entry({
      entryType: 'ISSUE',
      effectiveDate: d('2024-01-01'),
      quantity: 10,
      amount: 100,
      pricePerShare: 10,
    });
    const entries = [
      issue1,
      entry({ entryType: 'PAYMENT', effectiveDate: d('2024-01-10'), amount: 60 }),
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-01'),
        shareholderId: 'sh-2',
        quantity: 3,
        amount: 33.33,
      }),
      entry({
        entryType: 'PAYMENT',
        effectiveDate: d('2024-02-02'),
        shareholderId: 'sh-2',
        amount: 33.33,
      }),
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-03'),
        shareholderId: 'sh-2',
        shareClassId: 'cls-b',
        quantity: 1,
        amount: 500,
        pricePerShare: 500,
      }),
      entry({
        entryType: 'TRANSFER',
        effectiveDate: d('2024-03-01'),
        counterpartyShareholderId: 'sh-3',
        quantity: 4,
        amount: 40,
        pricePerShare: 10,
        paidInAmount: 24,
        transferReason: 'GIFT',
      }),
      entry({
        entryType: 'WITHDRAWAL',
        effectiveDate: d('2024-04-01'),
        shareholderId: 'sh-3',
        quantity: 2,
        pricePerShare: 10,
        amount: 15,
        paidInAmount: 12,
      }),
      entry({
        entryType: 'REPAYMENT',
        effectiveDate: d('2024-04-15'),
        shareholderId: 'sh-3',
        amount: 15,
      }),
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2024-05-01'),
        shareholderId: 'sh-3',
        quantity: 7,
        amount: 70,
        pricePerShare: 10,
      }),
    ];
    entries.push(
      entry({
        entryType: 'CORRECTION',
        effectiveDate: d('2024-05-01'),
        shareholderId: 'sh-3',
        correctsEntryId: entries[8].id,
      }),
      entry({
        entryType: 'EXCLUSION',
        effectiveDate: d('2024-06-01'),
        shareholderId: 'sh-2',
        quantity: 3,
        amount: 20,
        paidInAmount: 33.33,
      }),
    );

    const s = statement(entries, '2000-01-01', '2024-12-31');
    const rolled = new Map<string, { shares: number; subscribed: number; paidIn: number }>();
    for (const r of s.rows) {
      const key = `${r.shareholderId}/${r.shareClassId}`;
      const p = rolled.get(key) ?? { shares: 0, subscribed: 0, paidIn: 0 };
      p.shares += r.shares;
      p.subscribed = Math.round((p.subscribed + r.subscribed) * 100) / 100;
      p.paidIn = Math.round((p.paidIn + r.paidIn) * 100) / 100;
      rolled.set(key, p);
    }

    const calc = calculateHoldings({
      entries: entries.map(toCalc),
      shareClasses: [],
      asOf: d('2024-12-31'),
      lastSequenceNumber: seq,
    });
    const expected = new Map<string, { shares: number; subscribed: number; paidIn: number }>();
    for (const m of calc) {
      for (const c of m.classes) {
        expected.set(`${m.shareholderId}/${c.shareClassId}`, {
          shares: c.shares,
          subscribed: c.subscribedAmount,
          paidIn: c.paidInAmount,
        });
      }
    }
    const nonZero = new Map(
      [...rolled].filter(([, p]) => p.shares !== 0 || p.subscribed !== 0 || p.paidIn !== 0),
    );
    expect(nonZero).toEqual(expected);
    expect(expected.size).toBeGreaterThan(3);
    expect(s.reconciled).toBe(true);
  });

  it('a transfer gives two rows, nets to 0 per class, and moves the member', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2023-01-01'),
        quantity: 10,
        amount: 100,
        pricePerShare: 10,
      }),
      entry({ entryType: 'PAYMENT', effectiveDate: d('2023-01-02'), amount: 100 }),
      entry({
        entryType: 'TRANSFER',
        effectiveDate: d('2024-03-01'),
        counterpartyShareholderId: 'sh-2',
        quantity: 4,
        amount: 40,
        pricePerShare: 10,
        paidInAmount: 40,
        transferReason: 'INHERITANCE',
      }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31');

    expect(s.rows).toEqual([
      expect.objectContaining({
        sequenceNumber: 3,
        entryType: 'TRANSFER',
        memberRef: '1',
        counterpartyMemberRef: '2',
        shares: -4,
        subscribed: -40,
        paidIn: -40,
        transferReason: 'INHERITANCE',
      }),
      expect.objectContaining({
        sequenceNumber: 3,
        memberRef: '2',
        counterpartyMemberRef: '1',
        shares: 4,
        subscribed: 40,
        paidIn: 40,
      }),
    ]);
    expect(classLine(s, 'A').mutations).toEqual({ shares: 0, subscribed: 0, paidIn: 0 });
    expect(s.byType.find((t) => t.entryType === 'TRANSFER')).toMatchObject({ rows: 2, shares: 0 });
    expect(s.reconciled).toBe(true);
  });

  it('a transfer without counterparty gives one row', () => {
    const e = entry({ entryType: 'TRANSFER', quantity: 2, amount: 20, paidInAmount: 5 });
    const rows = entryRows(e, {
      memberRef: (id) => id,
      classCode: () => 'A',
      entry: () => undefined,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shares: -2,
      subscribed: -20,
      paidIn: -5,
      counterpartyMemberRef: null,
    });
  });

  it('WITHDRAWAL lowers capital by paidInAmount; REPAYMENT only fills repaid', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2023-01-01'),
        quantity: 10,
        amount: 100,
        pricePerShare: 10,
      }),
      entry({ entryType: 'PAYMENT', effectiveDate: d('2023-01-02'), amount: 80 }),
      entry({
        entryType: 'WITHDRAWAL',
        effectiveDate: d('2024-06-30'),
        quantity: 10,
        pricePerShare: 10,
        amount: 70,
        paidInAmount: 80,
      }),
      entry({ entryType: 'REPAYMENT', effectiveDate: d('2024-07-15'), amount: 70 }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31');

    expect(s.rows).toEqual([
      expect.objectContaining({
        entryType: 'WITHDRAWAL',
        shares: -10,
        subscribed: -100,
        paidIn: -80,
        exitValue: 70,
        repaid: null,
      }),
      expect.objectContaining({
        entryType: 'REPAYMENT',
        shares: 0,
        subscribed: 0,
        paidIn: 0,
        exitValue: null,
        repaid: 70,
      }),
    ]);
    expect(classLine(s, 'A').mutations).toEqual({ shares: -10, subscribed: -100, paidIn: -80 });
    expect(classLine(s, 'A').closing).toEqual({ shares: 0, subscribed: 0, paidIn: 0 });
    expect(s.byType.find((t) => t.entryType === 'REPAYMENT')).toMatchObject({
      rows: 1,
      repaid: 70,
      paidIn: 0,
    });
    expect(s.byType.find((t) => t.entryType === 'WITHDRAWAL')).toMatchObject({
      exitValue: 70,
      paidIn: -80,
    });
    expect(s.reconciled).toBe(true);
  });

  it('a CORRECTION in the period shows the original and the negated row, net 0', () => {
    const issue = entry({
      entryType: 'ISSUE',
      effectiveDate: d('2024-02-01'),
      quantity: 5,
      amount: 50,
      pricePerShare: 10,
    });
    const entries = [
      issue,
      entry({ entryType: 'CORRECTION', effectiveDate: d('2024-02-01'), correctsEntryId: issue.id }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31');

    expect(s.rows).toEqual([
      expect.objectContaining({
        sequenceNumber: 1,
        entryType: 'ISSUE',
        shares: 5,
        subscribed: 50,
        correctsSequenceNumber: null,
      }),
      expect.objectContaining({
        sequenceNumber: 2,
        entryType: 'CORRECTION',
        shares: -5,
        subscribed: -50,
        paidIn: 0,
        correctsSequenceNumber: 1,
      }),
    ]);
    expect(classLine(s, 'A').mutations).toEqual({ shares: 0, subscribed: 0, paidIn: 0 });
    expect(s.reconciled).toBe(true);
  });

  it('a closing that differs is not reconciled, with the exact difference per measure', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-01'),
        quantity: 5,
        amount: 50,
        pricePerShare: 10,
      }),
      entry({ entryType: 'PAYMENT', effectiveDate: d('2024-02-02'), amount: 50 }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31', {
      closing: new Map([['cls-a', { shares: 6, subscribed: 50, paidIn: 49.99 }]]),
    });

    const a = classLine(s, 'A');
    expect(a.expectedClosing).toEqual({ shares: 5, subscribed: 50, paidIn: 50 });
    expect(a.difference).toEqual({ shares: 1, subscribed: 0, paidIn: -0.01 });
    expect(a.reconciled).toBe(false);
    expect(classLine(s, 'B').reconciled).toBe(true);
    expect(s.total.difference).toEqual({ shares: 1, subscribed: 0, paidIn: -0.01 });
    expect(s.reconciled).toBe(false);
  });

  it('lists every class by code, plus a class seen only in the data', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        shareClassId: 'cls-x',
        quantity: 1,
        amount: 5,
        effectiveDate: d('2024-03-01'),
      }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31');
    expect(s.classes.map((c) => c.shareClassId)).toEqual(['cls-x', 'cls-a', 'cls-b']);
    expect(s.basis).toBe('register');
    expect(s.byType.map((t) => t.entryType)).toEqual([
      'ISSUE',
      'PAYMENT',
      'TRANSFER',
      'WITHDRAWAL',
      'EXCLUSION',
      'REPAYMENT',
      'CORRECTION',
    ]);
  });

  it('uses the shareholder id as member ref when there is no member number', () => {
    const entries = [
      entry({
        entryType: 'ISSUE',
        shareholderId: 'sh-9',
        quantity: 1,
        amount: 5,
        effectiveDate: d('2024-03-01'),
      }),
    ];
    const s = statement(entries, '2024-01-01', '2024-12-31');
    expect(s.rows[0].memberRef).toBe('sh-9');
  });

  it('paid before ISSUE: invisible in holdings-as-of, shown as a difference', () => {
    // PAYMENT dated before the member ever held a share. calculateHoldings counts it,
    // but HoldingsAsOfService drops members who never held a share (not a former member).
    const entries = [
      entry({ entryType: 'PAYMENT', effectiveDate: d('2024-03-01'), amount: 100 }),
      entry({
        entryType: 'ISSUE',
        effectiveDate: d('2024-05-01'),
        quantity: 10,
        amount: 100,
        pricePerShare: 10,
      }),
    ];
    const calc = calculateHoldings({
      entries: entries.map(toCalc),
      shareClasses: [],
      asOf: d('2024-03-31'),
      lastSequenceNumber: seq,
    });
    // The calculator has the payment but the member never held a share.
    expect(calc).toEqual([
      expect.objectContaining({ shareholderId: 'sh-1', totalPaidInAmount: 100, isMember: false }),
    ]);
    // HoldingsAsOfService keeps only isMember || heldSharesBefore, so this member is
    // dropped: closing on 2024-03-31 is empty.
    const s = statement(entries, '2024-03-01', '2024-03-31', { closing: new Map() });
    expect(classLine(s, 'A').mutations.paidIn).toBe(100);
    expect(classLine(s, 'A').difference.paidIn).toBe(-100);
    expect(s.reconciled).toBe(false);
  });
});
