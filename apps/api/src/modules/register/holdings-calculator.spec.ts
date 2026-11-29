import {
  CalcEntry,
  CalcShareClass,
  calculateClassTotals,
  calculateHoldings,
  calculateMembershipPeriods,
  calculateVotingBasis,
  deceasedOnOrBefore,
  effectiveEntries,
} from './holdings-calculator';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** Sequence cut-off that includes every entry (the default knownAt = now view). */
const ALL = Number.MAX_SAFE_INTEGER;

const classes: CalcShareClass[] = [
  { id: 'A', code: 'A', name: 'Class A', hasVotingRights: true, pricePerShare: 10 },
  { id: 'B', code: 'B', name: 'Class B', hasVotingRights: true, pricePerShare: 50 },
  { id: 'N', code: 'N', name: 'No vote', hasVotingRights: false, pricePerShare: 25 },
];

let seq = 0;
function e(
  p: Partial<CalcEntry> & Pick<CalcEntry, 'entryType' | 'shareholderId'> & { on?: string },
): CalcEntry {
  seq += 1;
  const effectiveDate = p.effectiveDate ?? d(p.on ?? '2024-01-01');
  return {
    id: p.id ?? `e${seq}`,
    sequenceNumber: p.sequenceNumber ?? seq,
    entryType: p.entryType,
    effectiveDate,
    shareholderId: p.shareholderId,
    counterpartyShareholderId: p.counterpartyShareholderId ?? null,
    shareClassId: p.shareClassId ?? 'A',
    quantity: p.quantity ?? 0,
    amount: p.amount ?? 0,
    paidInAmount: p.paidInAmount ?? 0,
    pricePerShare: p.pricePerShare ?? null,
    correctsEntryId: p.correctsEntryId ?? null,
  };
}

function holdings(entries: CalcEntry[], asOf: Date, upTo = ALL, deceased = {}) {
  return calculateHoldings({
    entries,
    shareClasses: classes,
    asOf,
    lastSequenceNumber: upTo,
    deceasedAt: new Map(Object.entries(deceased)),
  });
}

function member(entries: CalcEntry[], id: string, asOf: Date, upTo = ALL, deceased = {}) {
  return holdings(entries, asOf, upTo, deceased).find((m) => m.shareholderId === id);
}

const issue = (sh: string, qty: number, on = '2024-01-01', cls = 'A', price = 10) =>
  e({
    entryType: 'ISSUE',
    shareholderId: sh,
    quantity: qty,
    amount: qty * price,
    on,
    shareClassId: cls,
  });
const pay = (sh: string, amount: number, on = '2024-01-01', cls = 'A') =>
  e({ entryType: 'PAYMENT', shareholderId: sh, amount, on, shareClassId: cls });

beforeEach(() => {
  seq = 0;
});

describe('holdings calculator: entry effects', () => {
  it('ISSUE adds shares and subscribed capital, nothing paid in', () => {
    const m = member([issue('x', 10)], 'x', d('2024-02-01'));
    expect(m).toMatchObject({
      isMember: true,
      memberSince: d('2024-01-01'),
      totalShares: 10,
      totalSubscribedAmount: 100,
      totalPaidInAmount: 0,
    });
    expect(m?.classes).toEqual([
      {
        shareClassId: 'A',
        shareClassCode: 'A',
        shareClassName: 'Class A',
        hasVotingRights: true,
        shares: 10,
        subscribedAmount: 100,
        paidInAmount: 0,
        unpaidAmount: 100,
      },
    ]);
  });

  it('a partial PAYMENT leaves an unpaid amount', () => {
    const m = member([issue('x', 10), pay('x', 40)], 'x', d('2024-02-01'));
    expect(m?.classes[0]).toMatchObject({
      subscribedAmount: 100,
      paidInAmount: 40,
      unpaidAmount: 60,
    });
  });

  it('a full PAYMENT leaves nothing unpaid', () => {
    const m = member([issue('x', 10), pay('x', 100)], 'x', d('2024-02-01'));
    expect(m?.classes[0]).toMatchObject({ paidInAmount: 100, unpaidAmount: 0 });
    expect(m?.totalPaidInAmount).toBe(100);
  });

  it('sums cents without float drift', () => {
    const m = member([issue('x', 1), pay('x', 0.1), pay('x', 0.2)], 'x', d('2024-02-01'));
    expect(m?.totalPaidInAmount).toBe(0.3);
    expect(m?.classes[0].unpaidAmount).toBe(9.7);
  });

  it('a partial WITHDRAWAL reduces shares, subscribed and paid-in capital', () => {
    const entries = [
      issue('x', 10),
      pay('x', 100),
      e({
        entryType: 'WITHDRAWAL',
        shareholderId: 'x',
        quantity: 4,
        pricePerShare: 10,
        amount: 40,
        paidInAmount: 40,
        on: '2024-03-01',
      }),
    ];
    const m = member(entries, 'x', d('2024-03-01'));
    expect(m).toMatchObject({
      isMember: true,
      totalShares: 6,
      totalSubscribedAmount: 60,
      totalPaidInAmount: 60,
    });
  });

  it('a WITHDRAWAL without pricePerShare uses amount for subscribed capital', () => {
    const entries = [
      issue('x', 10),
      e({ entryType: 'EXCLUSION', shareholderId: 'x', quantity: 2, amount: 20, on: '2024-03-01' }),
    ];
    expect(member(entries, 'x', d('2024-03-01'))?.totalSubscribedAmount).toBe(80);
  });

  it('a TRANSFER moves shares, subscribed and paid-in capital between members', () => {
    const entries = [
      issue('x', 10),
      pay('x', 100),
      e({
        entryType: 'TRANSFER',
        shareholderId: 'x',
        counterpartyShareholderId: 'y',
        quantity: 3,
        pricePerShare: 10,
        amount: 30,
        paidInAmount: 30,
        on: '2024-04-01',
      }),
    ];
    const asOf = d('2024-04-01');
    expect(member(entries, 'x', asOf)).toMatchObject({
      totalShares: 7,
      totalSubscribedAmount: 70,
      totalPaidInAmount: 70,
    });
    expect(member(entries, 'y', asOf)).toMatchObject({
      isMember: true,
      memberSince: asOf,
      totalShares: 3,
      totalSubscribedAmount: 30,
      totalPaidInAmount: 30,
    });
  });

  it('a REPAYMENT has no effect on holdings', () => {
    const entries = [
      issue('x', 10),
      pay('x', 100),
      e({ entryType: 'REPAYMENT', shareholderId: 'x', amount: 100, on: '2024-05-01' }),
    ];
    expect(member(entries, 'x', d('2024-06-01'))).toMatchObject({
      totalShares: 10,
      totalSubscribedAmount: 100,
      totalPaidInAmount: 100,
    });
  });
});

describe('holdings calculator: dates and membership', () => {
  it('counts an entry effective exactly on the asOf day, not on the day before', () => {
    const entries = [issue('x', 10, '2024-01-01'), issue('x', 5, '2024-03-01')];
    expect(member(entries, 'x', d('2024-03-01'))?.totalShares).toBe(15);
    expect(member(entries, 'x', d('2024-02-29'))?.totalShares).toBe(10);
  });

  it('applies entries of one day in sequence order for membership periods', () => {
    const entries = [
      issue('x', 10, '2024-01-01'),
      e({
        entryType: 'WITHDRAWAL',
        shareholderId: 'x',
        quantity: 10,
        pricePerShare: 10,
        on: '2024-03-01',
      }),
      issue('x', 2, '2024-03-01'),
    ];
    expect(calculateMembershipPeriods(entries, 'x', ALL)).toEqual([
      { from: d('2024-01-01'), to: d('2024-03-01') },
      { from: d('2024-03-01'), to: null },
    ]);
    expect(member(entries, 'x', d('2024-03-01'))).toMatchObject({
      isMember: true,
      memberSince: d('2024-03-01'),
      totalShares: 2,
    });
  });

  it('a member who joined later is not returned before the first ISSUE', () => {
    const entries = [issue('x', 10, '2024-01-01'), issue('y', 2, '2024-06-01')];
    expect(member(entries, 'y', d('2024-05-31'))).toBeUndefined();
    expect(member(entries, 'y', d('2024-06-01'))?.isMember).toBe(true);
  });

  it('a WITHDRAWAL of all shares ends membership', () => {
    const entries = [
      issue('x', 10),
      e({
        entryType: 'WITHDRAWAL',
        shareholderId: 'x',
        quantity: 10,
        pricePerShare: 10,
        on: '2024-07-01',
      }),
    ];
    expect(member(entries, 'x', d('2024-06-30'))?.isMember).toBe(true);
    const after = member(entries, 'x', d('2024-07-01'));
    expect(after).toMatchObject({
      isMember: false,
      memberSince: null,
      totalShares: 0,
      classes: [],
    });
    expect(after?.heldSharesBefore).toBe(true);
    expect(calculateMembershipPeriods(entries, 'x', ALL)).toEqual([
      { from: d('2024-01-01'), to: d('2024-07-01') },
    ]);
  });

  it('an inheritance TRANSFER closes the source period and shows deceasedAt only from its date', () => {
    const entries = [
      issue('x', 10),
      e({
        entryType: 'TRANSFER',
        shareholderId: 'x',
        counterpartyShareholderId: 'y',
        quantity: 10,
        pricePerShare: 10,
        on: '2024-06-01',
      }),
    ];
    const deceased = { x: d('2024-05-20') };
    expect(member(entries, 'x', d('2024-05-01'), ALL, deceased)).toMatchObject({
      isMember: true,
      deceasedAt: null,
    });
    expect(member(entries, 'x', d('2024-05-20'), ALL, deceased)).toMatchObject({
      isMember: true,
      deceasedAt: d('2024-05-20'),
    });
    expect(member(entries, 'x', d('2024-06-01'), ALL, deceased)).toMatchObject({
      isMember: false,
      memberSince: null,
      totalShares: 0,
    });
    expect(member(entries, 'y', d('2024-06-01'), ALL, deceased)).toMatchObject({
      isMember: true,
      memberSince: d('2024-06-01'),
      totalShares: 10,
      deceasedAt: null,
    });
    expect(calculateMembershipPeriods(entries, 'x', ALL)).toEqual([
      { from: d('2024-01-01'), to: d('2024-06-01') },
    ]);
    expect(calculateMembershipPeriods(entries, 'y', ALL)).toEqual([
      { from: d('2024-06-01'), to: null },
    ]);
  });

  it('compares deceasedAt by its Brussels day', () => {
    // 22:30 UTC on 19 May is 00:30 on 20 May in Brussels (CEST).
    const deceasedAt = new Date('2024-05-19T22:30:00.000Z');
    expect(deceasedOnOrBefore(deceasedAt, d('2024-05-19'))).toBeNull();
    expect(deceasedOnOrBefore(deceasedAt, d('2024-05-20'))).toBe(deceasedAt);
    expect(deceasedOnOrBefore(null, d('2024-05-20'))).toBeNull();
  });

  it('a member who left and came back has two periods', () => {
    const entries = [
      issue('x', 10, '2022-01-01'),
      e({
        entryType: 'WITHDRAWAL',
        shareholderId: 'x',
        quantity: 10,
        pricePerShare: 10,
        on: '2022-06-01',
      }),
      issue('x', 3, '2023-01-01'),
    ];
    expect(calculateMembershipPeriods(entries, 'x', ALL)).toEqual([
      { from: d('2022-01-01'), to: d('2022-06-01') },
      { from: d('2023-01-01'), to: null },
    ]);
    expect(member(entries, 'x', d('2022-03-01'))?.memberSince).toEqual(d('2022-01-01'));
    expect(member(entries, 'x', d('2022-09-01'))?.isMember).toBe(false);
    expect(member(entries, 'x', d('2023-02-01'))).toMatchObject({
      isMember: true,
      memberSince: d('2023-01-01'),
      totalShares: 3,
    });
  });

  it('membership periods ignore entries after the sequence cut-off', () => {
    const entries = [
      issue('x', 10, '2022-01-01'),
      e({ entryType: 'WITHDRAWAL', shareholderId: 'x', quantity: 10, on: '2022-06-01' }),
    ];
    expect(calculateMembershipPeriods(entries, 'x', 1)).toEqual([
      { from: d('2022-01-01'), to: null },
    ]);
  });
});

describe('holdings calculator: corrections', () => {
  const wrong = () =>
    e({
      id: 'wrong',
      entryType: 'ISSUE',
      shareholderId: 'x',
      quantity: 10,
      amount: 100,
      on: '2024-01-01',
    });
  const correction = () =>
    e({
      entryType: 'CORRECTION',
      shareholderId: 'x',
      correctsEntryId: 'wrong',
      on: '2024-01-01',
    });
  const right = () =>
    e({
      entryType: 'ISSUE',
      shareholderId: 'x',
      quantity: 5,
      amount: 50,
      on: '2024-01-01',
    });

  it('a CORRECTION reverses the corrected entry once it is known', () => {
    const entries = [wrong(), correction(), right()];
    expect(member(entries, 'x', d('2024-02-01'))).toMatchObject({
      totalShares: 5,
      totalSubscribedAmount: 50,
      memberSince: d('2024-01-01'),
    });
    expect(effectiveEntries(entries, d('2024-02-01'), ALL).reversedIds).toEqual(new Set(['wrong']));
  });

  it('a cut-off before the correction shows the original entry', () => {
    const entries = [wrong(), correction(), right()];
    expect(member(entries, 'x', d('2024-02-01'), 1)).toMatchObject({
      totalShares: 10,
      totalSubscribedAmount: 100,
    });
    expect(effectiveEntries(entries, d('2024-02-01'), 1).reversedIds.size).toBe(0);
  });

  it('a correction of the only ISSUE leaves no member and no period', () => {
    const entries = [wrong(), correction()];
    expect(member(entries, 'x', d('2024-06-01'))).toBeUndefined();
    expect(calculateMembershipPeriods(entries, 'x', ALL)).toEqual([]);
  });

  it('ignores a correction whose target does not count', () => {
    const target = e({
      id: 't',
      entryType: 'ISSUE',
      shareholderId: 'x',
      quantity: 10,
      on: '2024-09-01',
    });
    const fix = e({
      entryType: 'CORRECTION',
      shareholderId: 'x',
      correctsEntryId: 't',
      on: '2024-01-01',
    });
    const entries = [issue('x', 2), target, fix];
    expect(member(entries, 'x', d('2024-06-01'))?.totalShares).toBe(2);
    expect(effectiveEntries(entries, d('2024-06-01'), ALL).reversedIds.size).toBe(0);
  });
});

describe('holdings calculator: voting basis and class totals', () => {
  const entries = () => [
    issue('x', 10, '2024-01-01', 'A', 10),
    pay('x', 75, '2024-01-01', 'A'),
    issue('x', 2, '2024-01-01', 'B', 50),
    pay('x', 100, '2024-01-01', 'B'),
    issue('x', 4, '2024-01-01', 'N', 25),
    issue('y', 3, '2024-01-01', 'A', 10),
  ];

  it('counts only voting classes and floors fully paid shares per class', () => {
    const members = holdings(entries(), d('2024-02-01'));
    const basis = calculateVotingBasis(members);
    expect(basis.find((b) => b.shareholderId === 'x')).toEqual({
      shareholderId: 'x',
      isMember: true,
      votingShares: 12,
      fullyPaidVotingShares: 9,
      unpaidAmountOnVotingShares: 25,
      deceasedAt: null,
    });
    expect(basis.find((b) => b.shareholderId === 'y')).toMatchObject({
      votingShares: 3,
      fullyPaidVotingShares: 0,
      unpaidAmountOnVotingShares: 30,
    });
  });

  it('uses the nominal per share from the register, not a class price changed after issue', () => {
    // Issued at 25 per share; class A is priced at 10 today. 50 paid = 2 shares fully paid.
    const members = holdings([issue('x', 4, '2024-01-01', 'A', 25), pay('x', 50)], d('2024-02-01'));
    expect(calculateVotingBasis(members)[0]).toMatchObject({
      votingShares: 4,
      fullyPaidVotingShares: 2,
      unpaidAmountOnVotingShares: 50,
    });
  });

  it('averages the nominal per share over lots issued at different prices', () => {
    // 2 x 10 + 2 x 30 = 80 for 4 shares: 20 per share on average. 50 paid = 2 shares.
    const members = holdings(
      [issue('x', 2, '2024-01-01', 'A', 10), issue('x', 2, '2024-03-01', 'A', 30), pay('x', 50)],
      d('2024-06-01'),
    );
    expect(calculateVotingBasis(members)[0]).toMatchObject({
      votingShares: 4,
      fullyPaidVotingShares: 2,
    });
  });

  it('shares issued at a nominal of 0 are fully paid', () => {
    const members = holdings([issue('x', 3, '2024-01-01', 'A', 0)], d('2024-02-01'));
    expect(calculateVotingBasis(members)[0]).toMatchObject({
      votingShares: 3,
      fullyPaidVotingShares: 3,
    });
  });

  it('a member with only non-voting shares has no voting shares', () => {
    const members = holdings([issue('z', 4, '2024-01-01', 'N', 25)], d('2024-02-01'));
    expect(calculateVotingBasis(members)[0]).toMatchObject({
      isMember: true,
      votingShares: 0,
      fullyPaidVotingShares: 0,
      unpaidAmountOnVotingShares: 0,
    });
  });

  it('class totals sum all members per class, including empty classes', () => {
    const members = holdings(entries(), d('2024-02-01'));
    expect(calculateClassTotals(members, classes)).toEqual([
      {
        shareClassId: 'A',
        shareClassCode: 'A',
        shareClassName: 'Class A',
        hasVotingRights: true,
        shares: 13,
        subscribedAmount: 130,
        paidInAmount: 75,
      },
      {
        shareClassId: 'B',
        shareClassCode: 'B',
        shareClassName: 'Class B',
        hasVotingRights: true,
        shares: 2,
        subscribedAmount: 100,
        paidInAmount: 100,
      },
      {
        shareClassId: 'N',
        shareClassCode: 'N',
        shareClassName: 'No vote',
        hasVotingRights: false,
        shares: 4,
        subscribedAmount: 100,
        paidInAmount: 0,
      },
    ]);
    expect(calculateClassTotals([], classes).every((c) => c.shares === 0)).toBe(true);
  });
});
