import { createHash } from 'crypto';
import { canonicalEntry, computeEntryHash, HashableEntry } from './register-hash';

const base: HashableEntry = {
  coopId: 'coop1',
  sequenceNumber: 3,
  entryType: 'ISSUE',
  effectiveDate: new Date('2024-03-01T00:00:00.000Z'),
  recordedAt: new Date('2024-03-02T10:11:12.345Z'),
  shareholderId: 'sh1',
  counterpartyShareholderId: null,
  shareClassId: 'cls1',
  quantity: 4,
  amount: '100',
  paidInAmount: 0,
  pricePerShare: 25,
  lotId: 'buy1',
  counterpartyLotId: null,
  groupId: null,
  transferReason: null,
  correctsEntryId: null,
  note: null,
  actorType: 'USER',
  actorUserId: 'user1',
  origin: 'LIVE',
  sourceType: 'REGISTRATION',
  sourceId: 'buy1',
  sourceRevision: 0,
};

describe('register hash', () => {
  it('serialises with fixed key order, fixed decimals, day dates and explicit nulls', () => {
    expect(canonicalEntry(base)).toBe(
      '{"coopId":"coop1","sequenceNumber":3,"entryType":"ISSUE","effectiveDate":"2024-03-01",' +
        '"recordedAt":"2024-03-02T10:11:12.345Z","shareholderId":"sh1",' +
        '"counterpartyShareholderId":null,"shareClassId":"cls1","quantity":4,' +
        '"amount":"100.00","paidInAmount":"0.00","pricePerShare":"25.00","lotId":"buy1",' +
        '"counterpartyLotId":null,"groupId":null,"transferReason":null,"correctsEntryId":null,' +
        '"note":null,"actorType":"USER","actorUserId":"user1","origin":"LIVE",' +
        '"sourceType":"REGISTRATION","sourceId":"buy1","sourceRevision":0}',
    );
  });

  it('is sha256 hex of previousHash + newline + canonical entry', () => {
    const prev = 'f'.repeat(64);
    const expected = createHash('sha256')
      .update(`${prev}\n${canonicalEntry(base)}`)
      .digest('hex');
    expect(computeEntryHash(prev, base)).toBe(expected);
    const first = createHash('sha256')
      .update(`\n${canonicalEntry(base)}`)
      .digest('hex');
    expect(computeEntryHash(null, base)).toBe(first);
    expect(computeEntryHash(null, base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable and independent of input key order and decimal representation', () => {
    const shuffled = Object.fromEntries(Object.entries(base).reverse()) as HashableEntry;
    const decimals = { ...base, amount: { toFixed: (n: number) => (100).toFixed(n) } };
    expect(computeEntryHash(null, shuffled)).toBe(computeEntryHash(null, base));
    expect(computeEntryHash(null, { ...base, amount: 100 })).toBe(computeEntryHash(null, base));
    expect(computeEntryHash(null, decimals)).toBe(computeEntryHash(null, base));
    expect(computeEntryHash(null, base)).toBe(computeEntryHash(null, { ...base }));
  });

  it('changes when any field or the previous hash changes', () => {
    const variants: Partial<HashableEntry>[] = [
      { coopId: 'coop2' },
      { sequenceNumber: 4 },
      { entryType: 'PAYMENT' },
      { effectiveDate: new Date('2024-03-02T00:00:00.000Z') },
      { recordedAt: new Date('2024-03-02T10:11:12.346Z') },
      { shareholderId: 'sh2' },
      { counterpartyShareholderId: 'sh2' },
      { shareClassId: 'cls2' },
      { quantity: 5 },
      { amount: '100.01' },
      { paidInAmount: 1 },
      { pricePerShare: null },
      { lotId: null },
      { counterpartyLotId: 'buy2' },
      { groupId: 'g1' },
      { transferReason: 'GIFT' },
      { correctsEntryId: 'e1' },
      { note: '' },
      { actorType: 'SYSTEM' },
      { actorUserId: null },
      { origin: 'BACKFILL' },
      { sourceType: 'PAYMENT' },
      { sourceId: 'buy2' },
      { sourceRevision: 1 },
    ];
    const original = computeEntryHash(null, base);
    const seen = new Set([original]);
    for (const change of variants) {
      const hash = computeEntryHash(null, { ...base, ...change });
      expect(hash).not.toBe(original);
      seen.add(hash);
    }
    expect(seen.size).toBe(variants.length + 1);
    expect(computeEntryHash('a'.repeat(64), base)).not.toBe(original);
  });
});
