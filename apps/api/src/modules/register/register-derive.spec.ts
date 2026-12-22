import {
  countOperationalHoldings,
  deriveRegisterEntries,
  RegisterSources,
  SourcePayment,
  SourceRegistration,
} from './register-derive';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

let n = 0;
function reg(data: Partial<SourceRegistration>): SourceRegistration {
  n += 1;
  return {
    id: `reg${n}`,
    shareholderId: 'alice',
    shareClassId: 'clsA',
    type: 'BUY',
    status: 'COMPLETED',
    quantity: 4,
    pricePerShare: 25,
    totalAmount: 100,
    registerDate: new Date('2024-01-10T09:00:00.000Z'),
    processedAt: null,
    createdAt: new Date(`2024-01-10T09:00:00.${String(n).padStart(3, '0')}Z`),
    sellsRegistrationId: null,
    fromShareholderId: null,
    toShareholderId: null,
    shareTransferId: null,
    processedByUserId: null,
    ...data,
  };
}

function pay(registrationId: string, data: Partial<SourcePayment> = {}): SourcePayment {
  n += 1;
  return {
    id: `pay${n}`,
    registrationId,
    amount: 100,
    bankDate: new Date('2024-01-15T12:00:00.000Z'),
    createdAt: new Date('2024-01-15T12:00:00.000Z'),
    matchedByUserId: null,
    ...data,
  };
}

const sources = (s: Partial<RegisterSources>): RegisterSources => ({
  registrations: [],
  payments: [],
  shareTransfers: [],
  ...s,
});

describe('deriveRegisterEntries', () => {
  it('maps an ACTIVE/COMPLETED BUY to ISSUE and its payments to PAYMENT', () => {
    const buy = reg({
      status: 'ACTIVE',
      // 23:30 UTC on 31 Dec is 1 Jan in Brussels
      registerDate: new Date('2023-12-31T23:30:00.000Z'),
      processedByUserId: 'admin1',
    });
    const p = pay(buy.id, { amount: '60.50', matchedByUserId: 'admin2' });
    const entries = deriveRegisterEntries(sources({ registrations: [buy], payments: [p] }), 'LIVE');

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      entryType: 'ISSUE',
      sourceType: 'REGISTRATION',
      sourceId: buy.id,
      effectiveDate: day('2024-01-01'),
      shareholderId: 'alice',
      counterpartyShareholderId: null,
      shareClassId: 'clsA',
      quantity: 4,
      amountCents: 10000,
      paidInCents: 0,
      priceCents: 2500,
      lotId: buy.id,
      counterpartyLotId: null,
      groupId: null,
      transferReason: null,
      actorType: 'USER',
      actorUserId: 'admin1',
      origin: 'LIVE',
    });
    expect(entries[1]).toMatchObject({
      entryType: 'PAYMENT',
      sourceType: 'PAYMENT',
      sourceId: p.id,
      effectiveDate: day('2024-01-15'),
      shareholderId: 'alice',
      quantity: 0,
      amountCents: 6050,
      paidInCents: 0,
      priceCents: null,
      lotId: buy.id,
      actorType: 'USER',
      actorUserId: 'admin2',
    });
  });

  it('ignores PENDING, PENDING_PAYMENT and CANCELLED rows and their payments', () => {
    const rows = [
      reg({ status: 'PENDING' }),
      reg({ status: 'PENDING_PAYMENT' }),
      reg({ status: 'CANCELLED' }),
      reg({ type: 'SELL', status: 'ACTIVE', sellsRegistrationId: 'x' }),
      reg({ type: 'SELL', status: 'PENDING', sellsRegistrationId: 'x' }),
    ];
    const payments = rows.map((r) => pay(r.id));
    expect(deriveRegisterEntries(sources({ registrations: rows, payments }), 'LIVE')).toEqual([]);
  });

  it('uses SYSTEM for live writes and UNKNOWN_BACKFILL for backfill when no user is known', () => {
    const buy = reg({});
    const p = pay(buy.id);
    const live = deriveRegisterEntries(sources({ registrations: [buy], payments: [p] }), 'LIVE');
    const backfill = deriveRegisterEntries(
      sources({ registrations: [buy], payments: [p] }),
      'BACKFILL',
    );
    expect(live.map((e) => [e.actorType, e.actorUserId, e.origin])).toEqual([
      ['SYSTEM', null, 'LIVE'],
      ['SYSTEM', null, 'LIVE'],
    ]);
    expect(backfill.map((e) => [e.actorType, e.actorUserId, e.origin])).toEqual([
      ['UNKNOWN_BACKFILL', null, 'BACKFILL'],
      ['UNKNOWN_BACKFILL', null, 'BACKFILL'],
    ]);
  });

  it('maps a completed SELL without recipient to WITHDRAWAL plus REPAYMENT per payment', () => {
    const buy = reg({ quantity: 10, pricePerShare: 25, totalAmount: 250 });
    const sell = reg({
      type: 'SELL',
      quantity: 4,
      // a SELL may carry another price; paid-in follows the sold BUY's price
      pricePerShare: 20,
      totalAmount: 80,
      sellsRegistrationId: buy.id,
      registerDate: new Date('2024-05-01T10:00:00.000Z'),
      processedAt: new Date('2024-06-01T10:00:00.000Z'),
      processedByUserId: 'admin1',
    });
    const repay = pay(sell.id, { amount: 80, bankDate: new Date('2024-06-03T10:00:00.000Z') });
    const entries = deriveRegisterEntries(
      sources({ registrations: [buy, sell], payments: [repay] }),
      'BACKFILL',
    );
    const withdrawal = entries.find((e) => e.entryType === 'WITHDRAWAL');
    const repayment = entries.find((e) => e.entryType === 'REPAYMENT');
    expect(withdrawal).toMatchObject({
      sourceType: 'REGISTRATION',
      sourceId: sell.id,
      effectiveDate: day('2024-06-01'),
      shareholderId: 'alice',
      counterpartyShareholderId: null,
      quantity: 4,
      amountCents: 8000,
      paidInCents: 10000,
      priceCents: 2500,
      lotId: buy.id,
      actorType: 'USER',
      actorUserId: 'admin1',
    });
    expect(repayment).toMatchObject({
      sourceType: 'PAYMENT',
      sourceId: repay.id,
      effectiveDate: day('2024-06-03'),
      quantity: 0,
      amountCents: 8000,
      lotId: buy.id,
      actorType: 'UNKNOWN_BACKFILL',
    });
  });

  it('falls back to registerDate and the SELL price when processedAt and the sold BUY are missing', () => {
    const sell = reg({
      type: 'SELL',
      quantity: 2,
      pricePerShare: 30,
      totalAmount: 60,
      sellsRegistrationId: 'gone',
      registerDate: new Date('2024-07-07T08:00:00.000Z'),
    });
    const [withdrawal] = deriveRegisterEntries(sources({ registrations: [sell] }), 'LIVE');
    expect(withdrawal).toMatchObject({
      entryType: 'WITHDRAWAL',
      effectiveDate: day('2024-07-07'),
      paidInCents: 6000,
      priceCents: 3000,
      lotId: 'gone',
    });
  });

  it('maps a multi-lot FIFO transfer to one TRANSFER per SELL sharing the groupId', () => {
    const lot1 = reg({ quantity: 3, pricePerShare: 25, totalAmount: 75 });
    const lot2 = reg({ quantity: 5, pricePerShare: 50, totalAmount: 250 });
    const transferDate = new Date('2024-03-31T22:00:00.000Z'); // 1 April in Brussels
    const createdAt = new Date('2024-04-02T08:00:00.000Z');
    const common = {
      registerDate: transferDate,
      processedAt: transferDate,
      createdAt,
      shareTransferId: 'st1',
      processedByUserId: 'admin9',
    };
    const sell1 = reg({
      ...common,
      id: 'c01',
      type: 'SELL',
      quantity: 3,
      pricePerShare: 25,
      totalAmount: 75,
      sellsRegistrationId: lot1.id,
      toShareholderId: 'bob',
    });
    const buy1 = reg({
      ...common,
      id: 'c02',
      shareholderId: 'bob',
      quantity: 3,
      pricePerShare: 25,
      totalAmount: 75,
      fromShareholderId: 'alice',
    });
    const sell2 = reg({
      ...common,
      id: 'c03',
      type: 'SELL',
      quantity: 2,
      pricePerShare: 50,
      totalAmount: 100,
      sellsRegistrationId: lot2.id,
      toShareholderId: 'bob',
    });
    const buy2 = reg({
      ...common,
      id: 'c04',
      shareholderId: 'bob',
      quantity: 2,
      pricePerShare: 50,
      totalAmount: 100,
      fromShareholderId: 'alice',
    });
    const synthetic = [sell1, buy1, sell2, buy2].map((r) =>
      pay(r.id, { amount: r.totalAmount, bankDate: transferDate, matchedByUserId: 'admin9' }),
    );
    const entries = deriveRegisterEntries(
      sources({
        registrations: [lot1, lot2, buy2, sell2, buy1, sell1],
        payments: synthetic,
        shareTransfers: [{ id: 'st1', reason: 'INHERITANCE', processedByUserId: 'admin7' }],
      }),
      'LIVE',
    );
    const transfers = entries.filter((e) => e.entryType === 'TRANSFER');
    expect(entries.map((e) => e.entryType).sort()).toEqual([
      'ISSUE',
      'ISSUE',
      'TRANSFER',
      'TRANSFER',
    ]);
    expect(transfers.find((t) => t.sourceId === sell1.id)).toMatchObject({
      sourceType: 'REGISTRATION',
      effectiveDate: day('2024-04-01'),
      shareholderId: 'alice',
      counterpartyShareholderId: 'bob',
      quantity: 3,
      amountCents: 7500,
      paidInCents: 7500,
      priceCents: 2500,
      lotId: lot1.id,
      counterpartyLotId: buy1.id,
      groupId: 'st1',
      transferReason: 'INHERITANCE',
      actorType: 'USER',
      actorUserId: 'admin7',
    });
    expect(transfers.find((t) => t.sourceId === sell2.id)).toMatchObject({
      quantity: 2,
      amountCents: 10000,
      paidInCents: 10000,
      priceCents: 5000,
      lotId: lot2.id,
      counterpartyLotId: buy2.id,
      groupId: 'st1',
    });
  });

  it('pairs a legacy transfer SELL with the closest matching BUY and uses reason OTHER', () => {
    const lot = reg({ quantity: 10, totalAmount: 250 });
    const sell = reg({
      type: 'SELL',
      quantity: 2,
      totalAmount: 50,
      sellsRegistrationId: lot.id,
      toShareholderId: 'bob',
      createdAt: new Date('2023-02-01T10:00:00.000Z'),
      registerDate: new Date('2023-02-01T10:00:00.000Z'),
      processedAt: new Date('2023-02-01T10:00:00.000Z'),
    });
    const farBuy = reg({
      shareholderId: 'bob',
      quantity: 2,
      totalAmount: 50,
      fromShareholderId: 'alice',
      createdAt: new Date('2023-08-01T10:00:00.000Z'),
    });
    const nearBuy = reg({
      shareholderId: 'bob',
      quantity: 2,
      totalAmount: 50,
      fromShareholderId: 'alice',
      createdAt: new Date('2023-02-01T10:00:00.050Z'),
    });
    const otherQty = reg({
      shareholderId: 'bob',
      quantity: 3,
      totalAmount: 75,
      fromShareholderId: 'alice',
      createdAt: new Date('2023-02-01T10:00:00.010Z'),
    });
    const entries = deriveRegisterEntries(
      sources({ registrations: [lot, sell, farBuy, nearBuy, otherQty] }),
      'BACKFILL',
    );
    const transfer = entries.find((e) => e.entryType === 'TRANSFER');
    expect(transfer).toMatchObject({
      sourceId: sell.id,
      counterpartyLotId: nearBuy.id,
      groupId: null,
      transferReason: 'OTHER',
      actorType: 'UNKNOWN_BACKFILL',
    });
    // transfer-in BUYs never become ISSUE entries
    expect(entries.filter((e) => e.entryType === 'ISSUE').map((e) => e.sourceId)).toEqual([lot.id]);
  });
});

describe('countOperationalHoldings', () => {
  it('counts held BUYs minus completed SELLs, and paid-in at the sold BUY price', () => {
    const buy = reg({ quantity: 10, pricePerShare: 25, totalAmount: 250 });
    const pending = reg({ status: 'PENDING', quantity: 99 });
    const sell = reg({
      type: 'SELL',
      quantity: 4,
      pricePerShare: 20,
      totalAmount: 80,
      sellsRegistrationId: buy.id,
    });
    const transferIn = reg({ shareholderId: 'bob', quantity: 2, fromShareholderId: 'carol' });
    const rows = countOperationalHoldings({
      registrations: [buy, pending, sell, transferIn],
      payments: [
        pay(buy.id, { amount: 200 }),
        pay(pending.id, { amount: 5 }),
        pay(sell.id, { amount: 80 }),
        pay(transferIn.id, { amount: 50 }),
      ],
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { shareholderId: 'alice', shareClassId: 'clsA', shares: 6, paidInCents: 10000 },
        { shareholderId: 'bob', shareClassId: 'clsA', shares: 2, paidInCents: 5000 },
      ]),
    );
    expect(rows).toHaveLength(2);
  });
});
