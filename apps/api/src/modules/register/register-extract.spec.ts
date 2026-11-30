import {
  BuildRegisterExtractInput,
  ExtractShareholder,
  buildRegisterExtractContent,
  canonicalJson,
  extractIdentity,
  registerExtractHash,
} from './register-extract';
import type { HoldingsAsOf, MemberHoldingAsOf, RegisterEntryView } from './register.types';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

// Fake people only. The extra fields are personal data the extract must never print.
const ANNA = {
  id: 'sh-anna',
  type: 'INDIVIDUAL' as const,
  memberNumber: 1,
  firstName: 'Anna',
  lastName: 'Testperson',
  companyName: null,
  companyId: null,
  address: { street: 'Teststraat', number: '1', postalCode: '9000', city: 'Gent' },
  nationalId: '85.07.30-033.28',
  email: 'anna@example.test',
  phone: '+32 470 00 00 00',
  bankIban: 'BE68539007547034',
  birthDate: new Date('1985-07-30'),
};
const BOB_BV = {
  id: 'sh-bob',
  type: 'COMPANY' as const,
  memberNumber: 2,
  firstName: 'Bob',
  lastName: 'Zaakvoerder',
  companyName: 'Voorbeeld BV',
  companyId: '0123.456.789',
  address: { street: 'Kaai', number: '9', postalCode: '2000', city: 'Antwerpen' },
  email: 'info@voorbeeld.test',
  bankIban: 'BE71096123456769',
};
const KIM = {
  id: 'sh-kim',
  type: 'MINOR' as const,
  memberNumber: 3,
  firstName: 'Kim',
  lastName: 'Junior',
  companyName: null,
  companyId: null,
  address: { city: 'Leuven' },
  nationalId: '15.01.01-123.45',
};

const classA = {
  id: 'cls-a',
  code: 'A',
  name: 'Coöperanten',
  pricePerShare: 250,
  hasVotingRights: true,
  dividendRateOverride: null,
};
const classB = {
  id: 'cls-b',
  code: 'B',
  name: 'Steunende',
  pricePerShare: 100,
  hasVotingRights: false,
  dividendRateOverride: 0.02,
};

function entry(
  partial: Partial<RegisterEntryView> & Pick<RegisterEntryView, 'id' | 'sequenceNumber'>,
): RegisterEntryView {
  return {
    entryType: 'ISSUE',
    effectiveDate: day('2024-01-10'),
    recordedAt: new Date('2024-01-10T10:00:00Z'),
    shareholderId: ANNA.id,
    counterpartyShareholderId: null,
    shareClassId: classA.id,
    quantity: 0,
    amount: 0,
    paidInAmount: 0,
    pricePerShare: null,
    transferReason: null,
    lotId: null,
    counterpartyLotId: null,
    groupId: null,
    correctsEntryId: null,
    reversed: false,
    actorType: 'SYSTEM',
    actorUserId: null,
    origin: 'LIVE',
    sourceType: 'REGISTRATION',
    sourceId: null,
    entryHash: `hash-${partial.id}`,
    ...partial,
  } as RegisterEntryView;
}

const ENTRIES: RegisterEntryView[] = [
  entry({ id: 'e1', sequenceNumber: 1, quantity: 4, amount: 1000, pricePerShare: 250 }),
  entry({ id: 'e2', sequenceNumber: 2, entryType: 'PAYMENT', amount: 1000 }),
  entry({
    id: 'e3',
    sequenceNumber: 3,
    shareholderId: BOB_BV.id,
    quantity: 10,
    amount: 1000,
    pricePerShare: 100,
    shareClassId: classB.id,
  }),
  entry({
    id: 'e4',
    sequenceNumber: 4,
    entryType: 'TRANSFER',
    effectiveDate: day('2024-06-01'),
    counterpartyShareholderId: KIM.id,
    quantity: 1,
    amount: 250,
    paidInAmount: 250,
    pricePerShare: 250,
    transferReason: 'GIFT',
  }),
  entry({
    id: 'e5',
    sequenceNumber: 5,
    entryType: 'PAYMENT',
    shareholderId: BOB_BV.id,
    shareClassId: classB.id,
    amount: 600,
    effectiveDate: day('2024-02-01'),
  }),
  entry({
    id: 'e6',
    sequenceNumber: 6,
    entryType: 'CORRECTION',
    shareholderId: BOB_BV.id,
    shareClassId: classB.id,
    amount: 600,
    correctsEntryId: 'e5',
    effectiveDate: day('2024-02-01'),
  }),
];

function member(
  shareholderId: string,
  classes: MemberHoldingAsOf['classes'],
  extra: Partial<MemberHoldingAsOf> = {},
): MemberHoldingAsOf {
  return {
    shareholderId,
    isMember: true,
    memberSince: day('2024-01-10'),
    deceasedAt: null,
    classes,
    totalShares: classes.reduce((s, c) => s + c.shares, 0),
    totalSubscribedAmount: classes.reduce((s, c) => s + c.subscribedAmount, 0),
    totalPaidInAmount: classes.reduce((s, c) => s + c.paidInAmount, 0),
    ...extra,
  };
}

const holdingA = (shares: number, paidIn: number) => ({
  shareClassId: classA.id,
  shareClassCode: 'A',
  shareClassName: classA.name,
  hasVotingRights: true,
  shares,
  subscribedAmount: shares * 250,
  paidInAmount: paidIn,
  unpaidAmount: Math.max(0, shares * 250 - paidIn),
});

function holdings(annaShares = 3): HoldingsAsOf {
  const members = [
    member(ANNA.id, [holdingA(annaShares, 750)]),
    member(BOB_BV.id, [
      {
        shareClassId: classB.id,
        shareClassCode: 'B',
        shareClassName: classB.name,
        hasVotingRights: false,
        shares: 10,
        subscribedAmount: 1000,
        paidInAmount: 0,
        unpaidAmount: 1000,
      },
    ]),
    member(KIM.id, [holdingA(1, 250)], { memberSince: day('2024-06-01') }),
  ];
  return {
    coopId: 'coop-1',
    asOf: day('2024-12-31'),
    knownAt: new Date('2025-01-01T00:00:00Z'),
    lastSequenceNumber: 6,
    members,
    classTotals: [
      {
        shareClassId: classA.id,
        shareClassCode: 'A',
        shareClassName: classA.name,
        hasVotingRights: true,
        shares: annaShares + 1,
        subscribedAmount: (annaShares + 1) * 250,
        paidInAmount: 1000,
      },
      {
        shareClassId: classB.id,
        shareClassCode: 'B',
        shareClassName: classB.name,
        hasVotingRights: false,
        shares: 10,
        subscribedAmount: 1000,
        paidInAmount: 0,
      },
    ],
  };
}

function input(overrides: Partial<BuildRegisterExtractInput> = {}): BuildRegisterExtractInput {
  return {
    scope: 'FULL',
    language: 'nl',
    asOf: day('2024-12-31'),
    coop: {
      name: 'Testcoöperatie CV',
      legalForm: 'Coöperatieve vennootschap',
      vatNumber: 'BE0999.999.999',
      coopAddress: { street: 'Marktplein', number: '5', postalCode: '3000', city: 'Leuven' },
    },
    shareClasses: [classB, classA],
    holdings: holdings(),
    entries: ENTRIES,
    shareholders: [KIM, BOB_BV, ANNA] as unknown as ExtractShareholder[],
    ...overrides,
  };
}

describe('buildRegisterExtractContent', () => {
  it('prints the coop identity, classes in code order, and the last sequence number', () => {
    const content = buildRegisterExtractContent(input());
    expect(content.coop).toEqual({
      name: 'Testcoöperatie CV',
      legalForm: 'Coöperatieve vennootschap',
      companyNumber: 'BE0999.999.999',
      registeredOffice: 'Marktplein 5, 3000 Leuven',
    });
    expect(content.asOf).toBe('2024-12-31');
    expect(content.lastSequenceNumber).toBe(6);
    expect(content.classes.map((c) => c.code)).toEqual(['A', 'B']);
    expect(content.classes[0]).toEqual({
      code: 'A',
      name: 'Coöperanten',
      pricePerShare: 250,
      hasVotingRights: true,
      dividendRate: null,
      totalShares: 4,
      subscribedAmount: 1000,
      paidInAmount: 1000,
    });
    expect(content.classes[1]).toMatchObject({ hasVotingRights: false, dividendRate: 0.02 });
  });

  it('is deterministic: same input, same canonical JSON and hash, whatever the input order', () => {
    const a = buildRegisterExtractContent(input());
    const b = buildRegisterExtractContent(
      input({
        shareClasses: [classA, classB],
        shareholders: [ANNA, KIM, BOB_BV] as unknown as ExtractShareholder[],
        entries: [...ENTRIES].reverse(),
      }),
    );
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(registerExtractHash(a)).toBe(registerExtractHash(b));
    expect(registerExtractHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps the hash stable across a JSON round trip (as stored in register_extracts.content)', () => {
    const content = buildRegisterExtractContent(input());
    const stored = JSON.parse(JSON.stringify(content));
    expect(registerExtractHash(stored)).toBe(registerExtractHash(content));
  });

  it('changes the hash when a holding changes', () => {
    const before = registerExtractHash(buildRegisterExtractContent(input()));
    const after = registerExtractHash(
      buildRegisterExtractContent(input({ holdings: holdings(2) })),
    );
    expect(after).not.toBe(before);
  });

  it('changes the hash with the language, which is printed', () => {
    const nl = registerExtractHash(buildRegisterExtractContent(input()));
    const fr = registerExtractHash(buildRegisterExtractContent(input({ language: 'fr' })));
    expect(fr).not.toBe(nl);
  });

  it('never includes national id, email, phone, bank account or birth date', () => {
    const json = canonicalJson(buildRegisterExtractContent(input()));
    for (const secret of [
      ANNA.nationalId,
      ANNA.email,
      ANNA.phone,
      ANNA.bankIban,
      BOB_BV.email,
      BOB_BV.bankIban,
      KIM.nationalId,
      '1985-07-30',
      'Teststraat',
    ]) {
      expect(json).not.toContain(secret);
    }
    expect(json).not.toMatch(/nationalId|email|phone|iban|birth/i);
  });

  it('builds the history per member with sequence numbers, transfers and corrections', () => {
    const content = buildRegisterExtractContent(input());
    const [anna, bob, kim] = content.members;

    expect(anna.history.map((l) => [l.sequenceNumber, l.entryType])).toEqual([
      [1, 'ISSUE'],
      [2, 'PAYMENT'],
      [4, 'TRANSFER'],
    ]);
    expect(anna.history[2]).toMatchObject({
      direction: 'OUT',
      counterparty: { memberNumber: 3, name: 'Kim Junior' },
      transferReason: 'GIFT',
      date: '2024-06-01',
      paidInAmount: 250,
    });
    expect(kim.history).toHaveLength(1);
    expect(kim.history[0]).toMatchObject({
      sequenceNumber: 4,
      direction: 'IN',
      counterparty: { memberNumber: 1, name: 'Anna Testperson' },
    });

    expect(bob.history.map((l) => l.sequenceNumber)).toEqual([3, 5, 6]);
    expect(bob.history[1]).toMatchObject({ reversedBySequenceNumber: 6 });
    expect(bob.history[2]).toMatchObject({
      entryType: 'CORRECTION',
      correctedEntryType: 'PAYMENT',
      correctsSequenceNumber: 5,
      direction: null,
    });
  });

  it('MEMBER scope prints one member, coop-wide class totals, and its own last sequence number', () => {
    const content = buildRegisterExtractContent(
      input({ scope: 'MEMBER', shareholderId: KIM.id, entries: [ENTRIES[3]] }),
    );
    expect(content.scope).toBe('MEMBER');
    expect(content.members).toHaveLength(1);
    expect(content.members[0].memberNumber).toBe(3);
    expect(content.classes[0].totalShares).toBe(4);
    expect(content.lastSequenceNumber).toBe(4);
  });
});

describe('extractIdentity', () => {
  it('natural person: name and place of residence only', () => {
    expect(extractIdentity(ANNA as unknown as ExtractShareholder)).toEqual({
      name: 'Anna Testperson',
      residence: 'Gent',
      companyNumber: null,
      registeredOffice: null,
    });
  });

  it('legal person: company name, company number and registered office', () => {
    expect(extractIdentity(BOB_BV as unknown as ExtractShareholder)).toEqual({
      name: 'Voorbeeld BV',
      residence: null,
      companyNumber: '0123.456.789',
      registeredOffice: 'Antwerpen',
    });
  });

  it('minor: name and place of residence', () => {
    expect(extractIdentity(KIM as unknown as ExtractShareholder)).toEqual({
      name: 'Kim Junior',
      residence: 'Leuven',
      companyNumber: null,
      registeredOffice: null,
    });
  });

  it('missing address gives null, not an empty string', () => {
    expect(
      extractIdentity({ ...(ANNA as unknown as ExtractShareholder), address: null }).residence,
    ).toBeNull();
  });
});

describe('canonicalJson', () => {
  it('sorts keys at every level and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,1]},"b":1}',
    );
  });

  it('rejects non-finite numbers', () => {
    expect(() => canonicalJson({ a: NaN })).toThrow(RangeError);
  });
});
