import type { RegisterExtractContent } from '@opencoop/pdf-templates';
import {
  ExtractShareholder,
  buildRegisterExtractContent,
  canonicalJson,
  registerExtractHash,
} from './register-extract';
import {
  PSEUDONYM_LABELS,
  partiesBySequence,
  pseudonymiseExtractContent,
} from './register-extract-pseudonymise';
import type { HoldingsAsOf, MemberHoldingAsOf, RegisterEntryView } from './register.types';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

// Fake people only.
const ANNA: ExtractShareholder = {
  id: 'sh-anna',
  type: 'INDIVIDUAL',
  memberNumber: 1,
  firstName: 'Anna',
  lastName: 'Testperson',
  companyName: null,
  companyId: null,
  address: { street: 'Teststraat', number: '1', postalCode: '9000', city: 'Gent' },
};
const BOB_BV: ExtractShareholder = {
  id: 'sh-bob',
  type: 'COMPANY',
  memberNumber: 2,
  firstName: 'Bob',
  lastName: 'Zaakvoerder',
  companyName: 'Voorbeeld BV',
  companyId: '0123.456.789',
  address: { city: 'Antwerpen' },
};
const NONUM: ExtractShareholder = {
  id: 'sh-nonum',
  type: 'INDIVIDUAL',
  memberNumber: null,
  firstName: 'Nora',
  lastName: 'Nummerloos',
  companyName: null,
  companyId: null,
  address: { city: 'Brugge' },
};
const PEOPLE = [ANNA, BOB_BV, NONUM];

const classA = {
  id: 'cls-a',
  code: 'A',
  name: 'Coöperanten',
  pricePerShare: 250,
  hasVotingRights: true,
  dividendRateOverride: null,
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
    quantity: 4,
    amount: 1000,
    paidInAmount: 0,
    pricePerShare: 250,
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

// Anna issues 4, Bob issues 4, Nora issues 4; Anna transfers 1 to Bob; that transfer
// is corrected (a correction with no parties of its own) and Anna transfers 1 to Nora.
const ENTRIES: RegisterEntryView[] = [
  entry({ id: 'e1', sequenceNumber: 1 }),
  entry({ id: 'e2', sequenceNumber: 2, shareholderId: BOB_BV.id }),
  entry({ id: 'e3', sequenceNumber: 3, shareholderId: NONUM.id }),
  entry({
    id: 'e4',
    sequenceNumber: 4,
    entryType: 'TRANSFER',
    effectiveDate: day('2024-06-01'),
    counterpartyShareholderId: BOB_BV.id,
    quantity: 1,
    amount: 250,
    paidInAmount: 250,
    transferReason: 'GIFT',
  }),
  entry({
    id: 'e5',
    sequenceNumber: 5,
    entryType: 'CORRECTION',
    effectiveDate: day('2024-06-01'),
    counterpartyShareholderId: null,
    correctsEntryId: 'e4',
    quantity: 1,
    amount: 250,
  }),
  entry({
    id: 'e6',
    sequenceNumber: 6,
    entryType: 'TRANSFER',
    effectiveDate: day('2024-07-01'),
    shareholderId: ANNA.id,
    counterpartyShareholderId: NONUM.id,
    quantity: 1,
    amount: 250,
    paidInAmount: 250,
    transferReason: 'SALE',
  }),
];

function member(shareholderId: string, shares: number): MemberHoldingAsOf {
  return {
    shareholderId,
    isMember: true,
    memberSince: day('2024-01-10'),
    deceasedAt: null,
    classes: [
      {
        shareClassId: classA.id,
        shareClassCode: 'A',
        shareClassName: classA.name,
        hasVotingRights: true,
        shares,
        subscribedAmount: shares * 250,
        paidInAmount: 0,
        unpaidAmount: shares * 250,
      },
    ],
    totalShares: shares,
    totalSubscribedAmount: shares * 250,
    totalPaidInAmount: 0,
  };
}

const HOLDINGS: HoldingsAsOf = {
  coopId: 'coop-1',
  asOf: day('2024-12-31'),
  knownAt: new Date('2025-01-01T00:00:00Z'),
  lastSequenceNumber: 6,
  members: [member(ANNA.id, 3), member(BOB_BV.id, 4), member(NONUM.id, 5)],
  classTotals: [
    {
      shareClassId: classA.id,
      shareClassCode: 'A',
      shareClassName: classA.name,
      shares: 12,
      subscribedAmount: 3000,
      paidInAmount: 0,
    },
  ],
} as unknown as HoldingsAsOf;

function build(scope: 'FULL' | 'MEMBER', shareholderId?: string, language = 'nl' as const) {
  return buildRegisterExtractContent({
    scope,
    language,
    asOf: day('2024-12-31'),
    coop: { name: 'Testcoop CV', legalForm: 'CV', vatNumber: 'BE0999999999', coopAddress: null },
    shareClasses: [classA],
    holdings: HOLDINGS,
    shareholderId,
    entries: ENTRIES,
    shareholders: PEOPLE,
  });
}

const PARTIES = partiesBySequence(ENTRIES);

/** The content with every name and identity field blanked: what must never change. */
function withoutPersonalData(content: RegisterExtractContent) {
  return JSON.parse(
    JSON.stringify(content, (key, value) =>
      key === 'identity' ? null : key === 'name' && typeof value === 'string' ? '' : value,
    ),
  );
}

const byNumber = (c: RegisterExtractContent, n: number | null) =>
  c.members.find((m) => m.memberNumber === n)!;

describe('pseudonymiseExtractContent', () => {
  it('in a FULL extract replaces only the target, as holder and as counterparty', () => {
    const before = build('FULL');
    const out = pseudonymiseExtractContent(before, {
      targetShareholderId: ANNA.id,
      extractShareholderId: null,
      parties: PARTIES,
    });

    expect(out.memberBlocks).toBe(1);
    expect(out.counterparties).toBe(3); // Bob: e4 and its correction e5; Nora: e6
    const anna = byNumber(out.content, 1);
    expect(anna.identity).toEqual({
      name: PSEUDONYM_LABELS.nl,
      residence: null,
      companyNumber: null,
      registeredOffice: null,
    });
    expect(anna.memberNumber).toBe(1);

    // Bob and Nora keep their own data; Anna's name is gone where they list her.
    expect(byNumber(out.content, 2).identity).toEqual(byNumber(before, 2).identity);
    expect(byNumber(out.content, null).identity).toEqual(byNumber(before, null).identity);
    const bobLines = byNumber(out.content, 2).history.filter((l) => l.counterparty);
    expect(bobLines.map((l) => l.counterparty)).toEqual([
      { memberNumber: 1, name: PSEUDONYM_LABELS.nl },
      { memberNumber: 1, name: PSEUDONYM_LABELS.nl },
    ]);
    expect(byNumber(out.content, null).history.find((l) => l.counterparty)?.counterparty).toEqual({
      memberNumber: 1,
      name: PSEUDONYM_LABELS.nl,
    });
    // Anna's own history still names her counterparties.
    expect(anna.history.map((l) => l.counterparty?.name ?? null)).toEqual([
      null,
      'Voorbeeld BV',
      'Voorbeeld BV',
      'Nora Nummerloos',
    ]);

    // Amounts, dates, numbers, quantities and classes are byte-identical.
    expect(canonicalJson(withoutPersonalData(out.content))).toBe(
      canonicalJson(withoutPersonalData(before)),
    );
    expect(canonicalJson(out.content)).not.toContain('Anna');
    expect(canonicalJson(out.content)).not.toContain('Gent');
  });

  it('does not change its input', () => {
    const before = build('FULL');
    const copy = canonicalJson(before);
    pseudonymiseExtractContent(before, {
      targetShareholderId: ANNA.id,
      extractShareholderId: null,
      parties: PARTIES,
    });
    expect(canonicalJson(before)).toBe(copy);
  });

  it("pseudonymises a legal person's name, company number and registered office", () => {
    const out = pseudonymiseExtractContent(build('FULL'), {
      targetShareholderId: BOB_BV.id,
      extractShareholderId: null,
      parties: PARTIES,
    });
    expect(byNumber(out.content, 2).identity).toEqual({
      name: PSEUDONYM_LABELS.nl,
      residence: null,
      companyNumber: null,
      registeredOffice: null,
    });
    expect(canonicalJson(out.content)).not.toMatch(/Voorbeeld|0123\.456\.789|Antwerpen/);
  });

  it("pseudonymises the target's MEMBER extract", () => {
    const before = build('MEMBER', ANNA.id, 'nl');
    const out = pseudonymiseExtractContent(before, {
      targetShareholderId: ANNA.id,
      extractShareholderId: ANNA.id,
      parties: PARTIES,
    });
    expect(out.memberBlocks).toBe(1);
    expect(out.content.members[0].identity.name).toBe(PSEUDONYM_LABELS.nl);
    expect(canonicalJson(withoutPersonalData(out.content))).toBe(
      canonicalJson(withoutPersonalData(before)),
    );
  });

  it("replaces the target as counterparty in another member's MEMBER extract", () => {
    const before = build('MEMBER', NONUM.id);
    const out = pseudonymiseExtractContent(before, {
      targetShareholderId: ANNA.id,
      extractShareholderId: NONUM.id,
      parties: PARTIES,
    });
    expect(out.memberBlocks).toBe(0);
    expect(out.counterparties).toBe(1);
    expect(out.content.members[0].identity).toEqual(before.members[0].identity);
    expect(canonicalJson(out.content)).not.toContain('Anna');
  });

  it('uses the label of the extract language and never the member data', () => {
    for (const language of ['nl', 'fr', 'de', 'en'] as const) {
      const out = pseudonymiseExtractContent(
        { ...build('FULL'), language },
        { targetShareholderId: NONUM.id, extractShareholderId: null, parties: PARTIES },
      );
      const nora = byNumber(out.content, null);
      expect(nora.identity.name).toBe(PSEUDONYM_LABELS[language]);
      expect(canonicalJson(out.content)).not.toMatch(/Nora|Nummerloos|Brugge/);
    }
  });

  it('is idempotent and leaves content without the target unchanged', () => {
    const once = pseudonymiseExtractContent(build('FULL'), {
      targetShareholderId: ANNA.id,
      extractShareholderId: null,
      parties: PARTIES,
    }).content;
    const twice = pseudonymiseExtractContent(once, {
      targetShareholderId: ANNA.id,
      extractShareholderId: null,
      parties: PARTIES,
    }).content;
    expect(registerExtractHash(twice)).toBe(registerExtractHash(once));

    const bobOnly = build('MEMBER', BOB_BV.id);
    const untouched = pseudonymiseExtractContent(bobOnly, {
      targetShareholderId: 'sh-someone-else',
      extractShareholderId: BOB_BV.id,
      parties: PARTIES,
    });
    expect(untouched.memberBlocks + untouched.counterparties).toBe(0);
    expect(canonicalJson(untouched.content)).toBe(canonicalJson(bobOnly));
  });

  it('refuses content it cannot resolve instead of guessing', () => {
    expect(() =>
      pseudonymiseExtractContent(build('FULL'), {
        targetShareholderId: ANNA.id,
        extractShareholderId: null,
        parties: new Map(),
      }),
    ).toThrow(/sequence number 1/);
    expect(() =>
      pseudonymiseExtractContent({ version: 2 } as never, {
        targetShareholderId: ANNA.id,
        extractShareholderId: null,
        parties: PARTIES,
      }),
    ).toThrow(/version/);
  });

  it('refuses a FULL member block without history: its member cannot be identified', () => {
    const content = build('FULL');
    byNumber(content, 2).history = [];
    expect(() =>
      pseudonymiseExtractContent(content, {
        targetShareholderId: ANNA.id,
        extractShareholderId: null,
        parties: PARTIES,
      }),
    ).toThrow(/member block without history/);
  });
});
