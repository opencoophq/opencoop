import type { DesiredEntry } from './register-derive';
import {
  assertCorrectionLimit,
  ExistingEntry,
  PlannedEntry,
  planRegisterSync,
  RegisterCorrectionLimitError,
} from './register-plan';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function desired(data: Partial<DesiredEntry>): DesiredEntry {
  return {
    entryType: 'ISSUE',
    sourceType: 'REGISTRATION',
    sourceId: 'buy1',
    effectiveDate: day('2024-01-10'),
    shareholderId: 'alice',
    counterpartyShareholderId: null,
    shareClassId: 'clsA',
    quantity: 4,
    amountCents: 10000,
    paidInCents: 0,
    priceCents: 2500,
    lotId: 'buy1',
    counterpartyLotId: null,
    groupId: null,
    transferReason: null,
    actorType: 'USER',
    actorUserId: 'admin1',
    origin: 'LIVE',
    sourceCreatedAt: new Date('2024-01-10T09:00:00.000Z'),
    ...data,
  };
}

/** Turn planned entries into stored entries, as the writer would. */
function store(planned: PlannedEntry[], from: ExistingEntry[] = []): ExistingEntry[] {
  let seq = from.length;
  return [
    ...from,
    ...planned.map((p) => {
      seq += 1;
      return { ...p, id: `e${seq}`, sequenceNumber: seq };
    }),
  ];
}

const payment = desired({
  entryType: 'PAYMENT',
  sourceType: 'PAYMENT',
  sourceId: 'pay1',
  effectiveDate: day('2024-01-15'),
  quantity: 0,
  priceCents: null,
  sourceCreatedAt: new Date('2024-01-15T09:00:00.000Z'),
});
const issue = desired({});

describe('planRegisterSync', () => {
  it('appends missing entries in (effectiveDate, source createdAt, sourceId) order', () => {
    const late = desired({ sourceId: 'buy0', effectiveDate: day('2024-02-01') });
    const sameDayLater = desired({
      sourceId: 'buyA',
      sourceCreatedAt: new Date('2024-01-10T10:00:00.000Z'),
    });
    const sameDaySameTime = desired({ sourceId: 'buy2' });
    const plan = planRegisterSync(
      [],
      [late, payment, sameDayLater, sameDaySameTime, issue],
      'LIVE',
    );
    expect(plan.entries.map((e) => e.sourceId)).toEqual(['buy1', 'buy2', 'buyA', 'pay1', 'buy0']);
    expect(plan.entries.every((e) => e.sourceRevision === 0 && e.correctsEntryId === null)).toBe(
      true,
    );
    expect(plan.appended).toBe(5);
    expect(plan.corrected).toBe(0);
    expect(plan.entries[0]).toMatchObject({ entryType: 'ISSUE', note: null, amountCents: 10000 });
  });

  it('is idempotent: a second plan over the stored result is empty', () => {
    const first = planRegisterSync([], [issue, payment], 'BACKFILL');
    const again = planRegisterSync(store(first.entries), [issue, payment], 'BACKFILL');
    expect(again.entries).toEqual([]);
  });

  it('does not correct when only the author or origin differs', () => {
    const stored = store(planRegisterSync([], [issue], 'LIVE').entries);
    const plan = planRegisterSync(
      stored,
      [{ ...issue, actorType: 'UNKNOWN_BACKFILL', actorUserId: null, origin: 'BACKFILL' }],
      'BACKFILL',
    );
    expect(plan.entries).toEqual([]);
  });

  it('corrects a changed payment date and appends revision 1 right after the correction', () => {
    const stored = store(planRegisterSync([], [issue, payment], 'LIVE').entries);
    const moved = { ...payment, effectiveDate: day('2024-01-20') };
    const plan = planRegisterSync(stored, [issue, moved], 'LIVE');

    expect(plan.corrected).toBe(1);
    expect(plan.appended).toBe(1);
    expect(plan.entries).toHaveLength(2);
    const [correction, replacement] = plan.entries;
    expect(correction).toMatchObject({
      entryType: 'CORRECTION',
      correctsEntryId: 'e2',
      sourceType: 'PAYMENT',
      sourceId: 'pay1',
      sourceRevision: 0,
      effectiveDate: day('2024-01-15'),
      shareholderId: 'alice',
      shareClassId: 'clsA',
      amountCents: 10000,
      lotId: 'buy1',
      actorType: 'SYSTEM',
      actorUserId: null,
      origin: 'LIVE',
      note: 'source changed',
    });
    expect(replacement).toMatchObject({
      entryType: 'PAYMENT',
      sourceRevision: 1,
      effectiveDate: day('2024-01-20'),
      correctsEntryId: null,
    });

    // and the result is stable
    const after = store(plan.entries, stored);
    expect(planRegisterSync(after, [issue, moved], 'LIVE').entries).toEqual([]);

    // a second change corrects revision 1 and appends revision 2
    const movedAgain = { ...payment, effectiveDate: day('2024-01-25') };
    const third = planRegisterSync(after, [issue, movedAgain], 'BACKFILL');
    expect(third.entries.map((e) => [e.entryType, e.sourceRevision, e.correctsEntryId])).toEqual([
      ['CORRECTION', 1, 'e4'],
      ['PAYMENT', 2, null],
    ]);
    expect(third.entries[0]).toMatchObject({ actorType: 'UNKNOWN_BACKFILL', origin: 'BACKFILL' });
  });

  it('only corrects an entry whose source vanished', () => {
    const stored = store(planRegisterSync([], [issue, payment], 'LIVE').entries);
    const plan = planRegisterSync(stored, [issue], 'LIVE');
    expect(plan.entries.map((e) => [e.entryType, e.correctsEntryId])).toEqual([
      ['CORRECTION', 'e2'],
    ]);
    expect(plan.appended).toBe(0);
    expect(plan.corrected).toBe(1);

    // a reversed entry is not corrected twice; a returning source gets revision 1
    const after = store(plan.entries, stored);
    expect(planRegisterSync(after, [issue], 'LIVE').entries).toEqual([]);
    const back = planRegisterSync(after, [issue, payment], 'LIVE');
    expect(back.entries.map((e) => [e.entryType, e.sourceRevision])).toEqual([['PAYMENT', 1]]);
  });

  it('a correction of a TRANSFER keeps the lots but not the counterparty', () => {
    const transfer = desired({
      entryType: 'TRANSFER',
      sourceId: 'sell1',
      counterpartyShareholderId: 'bob',
      counterpartyLotId: 'buyBob',
      groupId: 'st1',
      transferReason: 'GIFT',
      paidInCents: 10000,
    });
    const stored = store(planRegisterSync([], [transfer], 'LIVE').entries);
    const plan = planRegisterSync(stored, [{ ...transfer, quantity: 3 }], 'LIVE');
    expect(plan.entries[0]).toMatchObject({
      entryType: 'CORRECTION',
      shareholderId: 'alice',
      counterpartyShareholderId: null,
      counterpartyLotId: 'buyBob',
      groupId: 'st1',
      transferReason: 'GIFT',
      quantity: 4,
      paidInCents: 10000,
    });
  });

  it('gives each correction of one source its own revision when two entry types share it', () => {
    const transfer = desired({
      entryType: 'TRANSFER',
      sourceId: 'sell1',
      counterpartyShareholderId: 'bob',
    });
    const stored = store(planRegisterSync([], [transfer], 'LIVE').entries);
    const asWithdrawal = {
      ...transfer,
      entryType: 'WITHDRAWAL' as const,
      counterpartyShareholderId: null,
    };
    const step1 = planRegisterSync(stored, [asWithdrawal], 'LIVE');
    const after1 = store(step1.entries, stored);
    const step2 = planRegisterSync(after1, [], 'LIVE');
    expect(step2.entries.map((e) => [e.entryType, e.sourceRevision, e.correctsEntryId])).toEqual([
      ['CORRECTION', 1, after1[2].id],
    ]);
  });

  it('never touches MANUAL or EXIT_PAYOUT entries', () => {
    const stored = store(planRegisterSync([], [issue], 'LIVE').entries)[0];
    const manual: ExistingEntry = {
      ...stored,
      entryType: 'EXCLUSION',
      sourceType: 'MANUAL',
      sourceId: null,
    };
    const payout: ExistingEntry = {
      ...stored,
      id: 'e9',
      sequenceNumber: 2,
      entryType: 'REPAYMENT',
      sourceType: 'EXIT_PAYOUT',
      sourceId: 'payout1',
    };
    expect(planRegisterSync([manual, payout], [], 'LIVE').entries).toEqual([]);
  });
});

describe('assertCorrectionLimit', () => {
  it('throws when the plan holds more corrections than allowed (default 50)', () => {
    const issues = Array.from({ length: 51 }, (_, i) => desired({ sourceId: `b${i}` }));
    const stored = store(planRegisterSync([], issues, 'LIVE').entries);
    const plan = planRegisterSync(stored, [], 'LIVE');
    expect(plan.corrected).toBe(51);
    expect(() => assertCorrectionLimit(plan)).toThrow(RegisterCorrectionLimitError);
    expect(() => assertCorrectionLimit(plan, 51)).not.toThrow();
    expect(() => assertCorrectionLimit(plan, 10)).toThrow(/51 corrections.*limit is 10/);
  });
});
