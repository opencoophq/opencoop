import { Prisma } from '@opencoop/database';
import {
  MEMBER_COOP_KEYS,
  MEMBER_DIVIDEND_PAYOUT_KEYS,
  MEMBER_DIVIDEND_PERIOD_KEYS,
  MEMBER_DOCUMENT_KEYS,
  MEMBER_PAYMENT_KEYS,
  MEMBER_PROJECT_KEYS,
  MEMBER_REGISTRATION_COMPUTED_KEYS,
  MEMBER_REGISTRATION_KEYS,
  MEMBER_SHAREHOLDER_KEYS,
  MEMBER_SHARE_CLASS_KEYS,
  toMemberShareholder,
} from './member-shareholder.serializer';

/** Fields no member response may ever carry, added to every level of the fixture. */
const LEAKS = {
  notes: [{ id: 'n1', body: 'SECRET-NOTE' }],
  shareholderNotes: [{ body: 'SECRET-NOTE' }],
  internalNotes: 'SECRET-NOTE',
  deletedAt: new Date('2026-01-01'),
  futureAdminColumn: 'SECRET-NOTE',
};

/** An object with every listed key set to a recognisable value. */
function rowWith(keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, `v:${k}`]));
}

function buildFixture() {
  const payment = { ...rowWith(MEMBER_PAYMENT_KEYS), ...LEAKS };
  const registration = {
    ...rowWith(MEMBER_REGISTRATION_KEYS),
    ...rowWith(MEMBER_REGISTRATION_COMPUTED_KEYS),
    ...LEAKS,
    shareClass: { ...rowWith(MEMBER_SHARE_CLASS_KEYS), ...LEAKS },
    project: { ...rowWith(MEMBER_PROJECT_KEYS), ...LEAKS },
    payments: [payment, payment],
    giftClaimedByShareholder: { id: 'g1', firstName: 'A', lastName: 'B', ...LEAKS },
  };
  const payout = {
    ...rowWith(MEMBER_DIVIDEND_PAYOUT_KEYS),
    ...LEAKS,
    dividendPeriod: {
      ...rowWith(MEMBER_DIVIDEND_PERIOD_KEYS),
      ...LEAKS,
      coop: { name: 'Coop', ...LEAKS },
    },
  };
  return {
    ...rowWith(MEMBER_SHAREHOLDER_KEYS),
    ...LEAKS,
    coop: {
      ...rowWith(MEMBER_COOP_KEYS),
      ...LEAKS,
      channels: [{ logoUrl: 'logo.png', ...LEAKS }],
    },
    _count: { chargeCards: 2, notes: 5 },
    registrations: [registration],
    dividendPayouts: [payout],
    documents: [{ ...rowWith(MEMBER_DOCUMENT_KEYS), ...LEAKS }],
    // A relation that exists on Shareholder but is not part of the member view.
    beneficialOwners: [{ id: 'bo1', nationalId: 'SECRET-NOTE' }],
  };
}

const sorted = (o: object) => Object.keys(o).sort();

describe('toMemberShareholder', () => {
  it('drops unknown keys such as notes at every level', () => {
    const out = toMemberShareholder(buildFixture());
    const json = JSON.stringify(out);

    expect(json).not.toContain('SECRET-NOTE');
    for (const key of Object.keys(LEAKS)) {
      expect(json).not.toContain(`"${key}"`);
    }
    expect(json).not.toContain('"beneficialOwners"');
    expect((out as Record<string, unknown>)._count).toEqual({ chargeCards: 2 });
  });

  it('keeps every key the member endpoints returned before, and nothing else', () => {
    const out = toMemberShareholder(buildFixture()) as any;

    expect(sorted(out)).toEqual(
      [
        ...MEMBER_SHAREHOLDER_KEYS,
        'coop',
        '_count',
        'registrations',
        'dividendPayouts',
        'documents',
      ].sort(),
    );
    expect(sorted(out.coop)).toEqual([...MEMBER_COOP_KEYS, 'channels'].sort());
    expect(out.coop.channels).toEqual([{ logoUrl: 'logo.png' }]);

    const reg = out.registrations[0];
    expect(sorted(reg)).toEqual(
      [
        ...MEMBER_REGISTRATION_KEYS,
        ...MEMBER_REGISTRATION_COMPUTED_KEYS,
        'shareClass',
        'project',
        'payments',
        'giftClaimedByShareholder',
      ].sort(),
    );
    expect(sorted(reg.shareClass)).toEqual([...MEMBER_SHARE_CLASS_KEYS].sort());
    expect(sorted(reg.project)).toEqual([...MEMBER_PROJECT_KEYS].sort());
    expect(reg.payments).toHaveLength(2);
    expect(sorted(reg.payments[0])).toEqual([...MEMBER_PAYMENT_KEYS].sort());
    expect(reg.giftClaimedByShareholder).toEqual({ id: 'g1', firstName: 'A', lastName: 'B' });

    const payout = out.dividendPayouts[0];
    expect(sorted(payout)).toEqual([...MEMBER_DIVIDEND_PAYOUT_KEYS, 'dividendPeriod'].sort());
    expect(sorted(payout.dividendPeriod)).toEqual([...MEMBER_DIVIDEND_PERIOD_KEYS, 'coop'].sort());
    expect(payout.dividendPeriod.coop).toEqual({ name: 'Coop' });

    expect(sorted(out.documents[0])).toEqual([...MEMBER_DOCUMENT_KEYS].sort());
  });

  it('copies values unchanged and keeps Date, Decimal, Json and null as they are', () => {
    const createdAt = new Date('2025-03-01');
    const price = new Prisma.Decimal('250.00');
    const address = { street: 'Kerkstraat', number: '1', city: 'Gent' };
    const out = toMemberShareholder({
      id: 's1',
      createdAt,
      address,
      nationalId: '85.01.01-123.45',
      birthDate: null,
      registrations: [{ id: 'r1', pricePerShare: price, project: null, payments: [] }],
    }) as any;

    expect(out.createdAt).toBe(createdAt);
    expect(out.address).toBe(address);
    expect(out.nationalId).toBe('85.01.01-123.45');
    expect(out.birthDate).toBeNull();
    expect(out.registrations[0].pricePerShare).toBe(price);
    expect(out.registrations[0].project).toBeNull();
    expect(out.registrations[0].payments).toEqual([]);
  });

  it('does not add keys the row did not have (a narrower select stays narrow)', () => {
    const out = toMemberShareholder({ id: 's1', firstName: 'Jan', coop: { id: 'c1' } });

    expect(out).toEqual({ id: 's1', firstName: 'Jan', coop: { id: 'c1' } });
    expect(Object.keys(out)).toEqual(['id', 'firstName', 'coop']);
  });

  // Drift guard: the scalar lists above were copied from the Prisma models. When a model
  // gains a column this fails, so someone decides on purpose whether members may see it
  // (add it to the serializer) or not (add it to HIDDEN below).
  describe('allowlists against the Prisma models', () => {
    const HIDDEN: Record<string, string[]> = {
      Shareholder: [],
      Registration: [],
      ShareClass: [],
      Project: [],
      Payment: [],
      DividendPayout: [],
      DividendPeriod: [],
      ShareholderDocument: [],
    };
    const cases: Array<[string, Record<string, string>, readonly string[]]> = [
      ['Shareholder', Prisma.ShareholderScalarFieldEnum, MEMBER_SHAREHOLDER_KEYS],
      ['Registration', Prisma.RegistrationScalarFieldEnum, MEMBER_REGISTRATION_KEYS],
      ['ShareClass', Prisma.ShareClassScalarFieldEnum, MEMBER_SHARE_CLASS_KEYS],
      ['Project', Prisma.ProjectScalarFieldEnum, MEMBER_PROJECT_KEYS],
      ['Payment', Prisma.PaymentScalarFieldEnum, MEMBER_PAYMENT_KEYS],
      ['DividendPayout', Prisma.DividendPayoutScalarFieldEnum, MEMBER_DIVIDEND_PAYOUT_KEYS],
      ['DividendPeriod', Prisma.DividendPeriodScalarFieldEnum, MEMBER_DIVIDEND_PERIOD_KEYS],
      ['ShareholderDocument', Prisma.ShareholderDocumentScalarFieldEnum, MEMBER_DOCUMENT_KEYS],
    ];

    it.each(cases)('%s: every column is either allowlisted or hidden', (model, cols, keys) => {
      expect([...keys, ...HIDDEN[model]].sort()).toEqual(Object.keys(cols).sort());
    });
  });
});
