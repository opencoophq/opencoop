jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({ RegisterExtract: function RegisterExtract() {} }));

import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { renderToBuffer } from '@react-pdf/renderer';
import { RegisterService } from './register.service';
import { registerExtractHash } from './register-extract';
import type { HoldingsAsOf, RegisterEntryView } from './register.types';

const COOP = 'coop-1';
const OTHER_COOP = 'coop-2';
const renderMock = renderToBuffer as jest.MockedFunction<typeof renderToBuffer>;

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

const SHAREHOLDERS = [
  {
    id: 'sh-1',
    coopId: COOP,
    type: 'INDIVIDUAL',
    memberNumber: 7,
    firstName: 'Fien',
    lastName: 'Fictief',
    companyName: null,
    companyId: null,
    address: { city: 'Brugge' },
  },
  {
    id: 'sh-2',
    coopId: COOP,
    type: 'COMPANY',
    memberNumber: null,
    firstName: null,
    lastName: null,
    companyName: 'Proef NV',
    companyId: '0987.654.321',
    address: { city: 'Namen' },
  },
];

const HOLDINGS: HoldingsAsOf = {
  coopId: COOP,
  asOf: day('2025-06-30'),
  knownAt: new Date('2025-07-01T00:00:00Z'),
  lastSequenceNumber: 2,
  members: ['sh-1', 'sh-2'].map((id) => ({
    shareholderId: id,
    isMember: true,
    memberSince: day('2025-01-01'),
    deceasedAt: null,
    classes: [
      {
        shareClassId: 'cls-a',
        shareClassCode: 'A',
        shareClassName: 'Gewoon',
        hasVotingRights: true,
        shares: 2,
        subscribedAmount: 200,
        paidInAmount: 200,
        unpaidAmount: 0,
      },
    ],
    totalShares: 2,
    totalSubscribedAmount: 200,
    totalPaidInAmount: 200,
  })),
  classTotals: [
    {
      shareClassId: 'cls-a',
      shareClassCode: 'A',
      shareClassName: 'Gewoon',
      hasVotingRights: true,
      shares: 4,
      subscribedAmount: 400,
      paidInAmount: 400,
    },
  ],
};

const ENTRIES: RegisterEntryView[] = [
  {
    id: 'e1',
    sequenceNumber: 1,
    entryType: 'TRANSFER',
    effectiveDate: day('2025-03-01'),
    recordedAt: new Date('2025-03-01T10:00:00Z'),
    shareholderId: 'sh-1',
    counterpartyShareholderId: 'sh-2',
    shareClassId: 'cls-a',
    quantity: 1,
    amount: 100,
    paidInAmount: 100,
    pricePerShare: 100,
    transferReason: 'SALE',
    lotId: null,
    counterpartyLotId: null,
    groupId: null,
    correctsEntryId: null,
    reversed: false,
    actorType: 'USER',
    actorUserId: 'u-1',
    origin: 'LIVE',
    sourceType: 'REGISTRATION',
    sourceId: 'r-1',
    entryHash: 'h1',
  } as RegisterEntryView,
];

/** Prisma stub whose reads honour the coopId filter, so a wrong coop finds nothing. */
function prismaStub(
  extracts: Array<Record<string, unknown>> = [],
  { initialised = true }: { initialised?: boolean } = {},
) {
  const inCoop = (where: { coopId?: string }) => (row: { coopId: string }) =>
    row.coopId === where.coopId;
  return {
    shareholder: {
      findFirst: jest.fn(
        async ({ where }) =>
          SHAREHOLDERS.find((s) => inCoop(where)(s) && s.id === where.id) ?? null,
      ),
      findMany: jest.fn(async ({ where }) =>
        SHAREHOLDERS.filter((s) => inCoop(where)(s) && where.id.in.includes(s.id)),
      ),
    },
    shareClass: {
      findMany: jest.fn(async ({ where }) =>
        where.coopId === COOP
          ? [
              {
                id: 'cls-a',
                code: 'A',
                name: 'Gewoon',
                pricePerShare: 100,
                hasVotingRights: true,
                dividendRateOverride: null,
              },
            ]
          : [],
      ),
    },
    coop: {
      findUnique: jest.fn(async ({ where }) =>
        where.id === COOP
          ? {
              name: 'Proefcoöperatie',
              legalForm: 'CV',
              vatNumber: '0111.222.333',
              coopAddress: null,
              registerInitialisedAt: initialised ? new Date('2026-11-29T12:00:00.000Z') : null,
            }
          : null,
      ),
    },
    user: { findUnique: jest.fn(async () => ({ preferredLanguage: 'fr' })) },
    registerEntry: {
      // Entries exist either way: only the marker decides whether the register is initialised.
      findFirst: jest.fn(async ({ where }) => (where.coopId === COOP ? { id: 'e1' } : null)),
    },
    registerExtract: {
      create: jest.fn(async (_args: any) => ({ id: 'ext-1' })),
      // Mirrors `coopId AND (contentHash = h OR originalContentHash = h)`.
      findFirst: jest.fn(
        async ({ where }) =>
          extracts.find(
            (r) =>
              r.coopId === where.coopId &&
              where.OR.some(
                (c: Record<string, string>) =>
                  (c.contentHash !== undefined && c.contentHash === r.contentHash) ||
                  (c.originalContentHash !== undefined &&
                    c.originalContentHash === r.originalContentHash),
              ),
          ) ?? null,
      ),
    },
  };
}

function build(prisma = prismaStub()) {
  const holdings = {
    getHoldingsAsOf: jest.fn(async () => HOLDINGS),
    getEntriesAsOf: jest.fn(async () => ENTRIES),
  };
  const sync = {
    syncCoop: jest.fn(async () => ({
      coopId: COOP,
      appended: 0,
      corrected: 0,
      lastSequenceNumber: 2,
      dryRun: false,
    })),
    reconcile: jest.fn(async () => ({ coopId: COOP, ok: true })),
  };
  const service = new RegisterService(prisma as never, holdings as never, sync as never);
  return { service, prisma, holdings, sync };
}

beforeEach(() => {
  renderMock.mockReset();
  renderMock.mockResolvedValue(Buffer.from('%PDF-1.3 fake') as never);
});

describe('RegisterService reads', () => {
  it('enriches holdings with member number, name and type', async () => {
    const { service, holdings } = build();
    const out = await service.getHoldings(COOP, { asOf: '2025-06-30' }, true);
    expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(COOP, day('2025-06-30'), {
      knownAt: undefined,
      includeFormerMembers: false,
    });
    expect(out.members.map((m) => [m.memberNumber, m.name, m.type])).toEqual([
      [7, 'Fien Fictief', 'INDIVIDUAL'],
      [null, 'Proef NV', 'COMPANY'],
    ]);
  });

  it('says whether the register is initialised, from the marker and not from the entries', async () => {
    const initialised = await build().service.getHoldings(COOP, {}, true);
    expect(initialised.registerInitialised).toBe(true);
    const fresh = await build(prismaStub([], { initialised: false })).service.getHoldings(
      COOP,
      {},
      true,
    );
    expect(fresh.registerInitialised).toBe(false);
  });

  it('masks names without canViewPII, with the same label as the other admin lists', async () => {
    const { service } = build();
    const out = await service.getHoldings(COOP, {}, false);
    expect(out.members.map((m) => m.name)).toEqual(['Aandeelhouder #7', 'Aandeelhouder #sh-2']);
    expect(JSON.stringify(out)).not.toMatch(/Fien|Fictief|Proef NV/);

    const entries = await service.getEntries(COOP, {}, false);
    expect(entries[0].shareholder.name).toBe('Aandeelhouder #7');
    expect(entries[0].counterparty?.name).toBe('Aandeelhouder #sh-2');
    expect(JSON.stringify(entries)).not.toMatch(/Fien|Fictief|Proef NV/);
  });

  it('passes knownAt, includeFormerMembers and shareholderId through', async () => {
    const { service, holdings } = build();
    await service.getHoldings(
      COOP,
      { asOf: '2025-06-30', knownAt: '2025-07-01T12:00:00Z', includeFormerMembers: 'true' },
      true,
    );
    expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(COOP, day('2025-06-30'), {
      knownAt: new Date('2025-07-01T12:00:00Z'),
      includeFormerMembers: true,
    });
    await service.getEntries(COOP, { asOf: '2025-06-30', shareholderId: 'sh-1' }, true);
    expect(holdings.getEntriesAsOf).toHaveBeenCalledWith(COOP, day('2025-06-30'), {
      knownAt: undefined,
      shareholderIds: ['sh-1'],
    });
  });

  it('rejects an impossible day with 400', async () => {
    const { service } = build();
    await expect(service.getHoldings(COOP, { asOf: '2025-02-30' }, true)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('defaults asOf to today in Brussels', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2025-12-31T23:30:00Z')); // 1 Jan 00:30 in Brussels
    try {
      const { service, holdings } = build();
      await service.getHoldings(COOP, {}, true);
      expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(
        COOP,
        day('2026-01-01'),
        expect.anything(),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses the route coopId in every query', async () => {
    const { service, prisma, holdings } = build();
    await service.getHoldings(COOP, {}, true);
    await service.getEntries(COOP, {}, true);
    await service.generateExtract(COOP, {}, 'u-1');
    const calls = [
      ...prisma.shareholder.findMany.mock.calls,
      ...prisma.shareClass.findMany.mock.calls,
    ];
    expect(calls.length).toBeGreaterThan(0);
    for (const [args] of calls) expect(args.where.coopId).toBe(COOP);
    for (const [coopId] of holdings.getHoldingsAsOf.mock.calls as unknown[][]) {
      expect(coopId).toBe(COOP);
    }
    expect(prisma.coop.findUnique.mock.calls[0][0].where.id).toBe(COOP);
    expect(prisma.registerExtract.create.mock.calls[0][0].data.coopId).toBe(COOP);
  });
});

describe('RegisterService.generateExtract', () => {
  it('syncs first, then logs the extract with the same hash it printed', async () => {
    const { service, prisma, sync } = build();
    const out = await service.generateExtract(COOP, { asOf: '2025-06-30', locale: 'de' }, 'u-1');

    expect(sync.syncCoop).toHaveBeenCalledWith(COOP, 'BACKFILL');
    expect(sync.syncCoop.mock.invocationCallOrder[0]).toBeLessThan(
      renderMock.mock.invocationCallOrder[0],
    );

    const printed = (renderMock.mock.calls[0][0] as unknown as { props: any }).props;
    const row = prisma.registerExtract.create.mock.calls[0][0].data;
    expect(printed.contentHash).toBe(row.contentHash);
    expect(row.contentHash).toBe(registerExtractHash(row.content));
    expect(printed.content).toEqual(row.content);
    expect(row).toMatchObject({
      coopId: COOP,
      scope: 'FULL',
      shareholderId: null,
      asOf: day('2025-06-30'),
      language: 'de',
      lastSequenceNumber: 2,
      generatedByUserId: 'u-1',
    });
    expect(out).toMatchObject({ extractId: 'ext-1', contentHash: row.contentHash });
    expect(out.filename).toBe('register-extract-2025-06-30.pdf');
    expect(out.pdf.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('reads holdings and entries with one cut-off: the last sequence number of the sync', async () => {
    const { service, holdings, sync } = build();
    sync.syncCoop.mockResolvedValueOnce({
      coopId: COOP,
      appended: 1,
      corrected: 0,
      lastSequenceNumber: 41,
      dryRun: false,
    });
    holdings.getHoldingsAsOf.mockResolvedValueOnce({ ...HOLDINGS, lastSequenceNumber: 41 });
    await service.generateExtract(COOP, { asOf: '2025-06-30' }, 'u-1');

    const [, , holdingsOpts] = holdings.getHoldingsAsOf.mock.calls[0] as unknown as [
      string,
      Date,
      { knownAt?: Date; maxSequenceNumber: number },
    ];
    const [, , entriesOpts] = holdings.getEntriesAsOf.mock.calls[0] as unknown as [
      string,
      Date,
      { knownAt?: Date; maxSequenceNumber: number },
    ];
    expect(holdingsOpts.maxSequenceNumber).toBe(41);
    expect(entriesOpts.maxSequenceNumber).toBe(41);
    // No app-clock knownAt: clock skew with the database must not drop synced entries.
    expect(holdingsOpts).not.toHaveProperty('knownAt');
    expect(entriesOpts).not.toHaveProperty('knownAt');
  });

  it('returns 503 and writes no row when the holdings stop short of the synced sequence', async () => {
    const { service, prisma, holdings, sync } = build();
    sync.syncCoop.mockResolvedValueOnce({
      coopId: COOP,
      appended: 1,
      corrected: 0,
      lastSequenceNumber: 41,
      dryRun: false,
    });
    holdings.getHoldingsAsOf.mockResolvedValueOnce({ ...HOLDINGS, lastSequenceNumber: 40 });
    await expect(service.generateExtract(COOP, {}, 'u-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(renderMock).not.toHaveBeenCalled();
    expect(prisma.registerExtract.create).not.toHaveBeenCalled();
  });

  it('returns 409 for a coop without the initialisation marker, and syncs or writes nothing', async () => {
    const { service, prisma, sync } = build(prismaStub([], { initialised: false }));
    const call = service.generateExtract(COOP, {}, 'u-1');
    await expect(call).rejects.toBeInstanceOf(ConflictException);
    await expect(call).rejects.toThrow(
      'Register not initialised for this coop; run the backfill first',
    );
    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { id: COOP },
      select: { registerInitialisedAt: true },
    });
    expect(sync.syncCoop).not.toHaveBeenCalled();
    expect(renderMock).not.toHaveBeenCalled();
    expect(prisma.registerExtract.create).not.toHaveBeenCalled();
  });

  it('renders the PDF before it writes the row', async () => {
    const { service, prisma } = build();
    await service.generateExtract(COOP, {}, 'u-1');
    expect(renderMock.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.registerExtract.create.mock.invocationCallOrder[0],
    );
  });

  it('returns 503 and writes no row when the sync fails', async () => {
    const { service, prisma, sync } = build();
    sync.syncCoop.mockRejectedValueOnce(new Error('lock timeout'));
    await expect(service.generateExtract(COOP, {}, 'u-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(renderMock).not.toHaveBeenCalled();
    expect(prisma.registerExtract.create).not.toHaveBeenCalled();
  });

  it('MEMBER scope: one member, scope and shareholderId on the row', async () => {
    const { service, prisma, holdings } = build();
    const out = await service.generateExtract(COOP, { shareholderId: 'sh-1' }, 'u-1');
    expect(holdings.getEntriesAsOf).toHaveBeenCalledWith(COOP, expect.any(Date), {
      maxSequenceNumber: 2,
      shareholderIds: ['sh-1'],
    });
    const row = prisma.registerExtract.create.mock.calls[0][0].data;
    expect(row).toMatchObject({ scope: 'MEMBER', shareholderId: 'sh-1' });
    expect(row.content.members).toHaveLength(1);
    expect(out.filename).toMatch(/-member-7\.pdf$/);
  });

  it('a member of another coop is not found and nothing is synced or written', async () => {
    const { service, prisma, sync } = build();
    await expect(
      service.generateExtract(OTHER_COOP, { shareholderId: 'sh-1' }, 'u-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.shareholder.findFirst.mock.calls[0][0].where).toEqual({
      coopId: OTHER_COOP,
      id: 'sh-1',
    });
    expect(sync.syncCoop).not.toHaveBeenCalled();
    expect(prisma.registerExtract.create).not.toHaveBeenCalled();
  });

  it('falls back to the user language, then nl', async () => {
    const { service, prisma } = build();
    await service.generateExtract(COOP, {}, 'u-1');
    expect(prisma.registerExtract.create.mock.calls[0][0].data.language).toBe('fr');

    prisma.user.findUnique.mockResolvedValueOnce({ preferredLanguage: 'es' } as never);
    await service.generateExtract(COOP, {}, 'u-1');
    expect(prisma.registerExtract.create.mock.calls[1][0].data.language).toBe('nl');
  });
});

describe('RegisterService.verifyExtract', () => {
  const HASH = 'a'.repeat(64);
  const stored = [
    {
      id: 'ext-9',
      coopId: COOP,
      contentHash: HASH,
      scope: 'MEMBER',
      asOf: day('2025-06-30'),
      language: 'nl',
      createdAt: new Date('2025-07-01T08:00:00Z'),
      lastSequenceNumber: 12,
      shareholderId: 'sh-1',
      pseudonymisedAt: null,
      originalContentHash: null,
    },
    {
      id: 'ext-10',
      coopId: COOP,
      contentHash: 'c'.repeat(64),
      scope: 'FULL',
      asOf: day('2025-12-31'),
      language: 'fr',
      createdAt: new Date('2026-01-02T08:00:00Z'),
      lastSequenceNumber: 20,
      shareholderId: null,
      pseudonymisedAt: new Date('2027-03-01T09:00:00Z'),
      originalContentHash: 'b'.repeat(64),
    },
  ];

  it('finds a fingerprint of this coop, case-insensitively', async () => {
    const { service } = build(prismaStub(stored));
    const out = await service.verifyExtract(COOP, HASH.toUpperCase());
    expect(out.found).toBe(true);
    expect(out.extract).toMatchObject({
      id: 'ext-9',
      asOf: '2025-06-30',
      lastSequenceNumber: 12,
      pseudonymisedAt: null,
      contentReproducible: true,
    });
  });

  it('finds a pseudonymised extract by the fingerprint it was issued with', async () => {
    const { service, prisma } = build(prismaStub(stored));
    const out = await service.verifyExtract(COOP, 'B'.repeat(64));
    expect(out).toEqual({
      found: true,
      extract: {
        id: 'ext-10',
        scope: 'FULL',
        asOf: '2025-12-31',
        language: 'fr',
        createdAt: new Date('2026-01-02T08:00:00Z'),
        lastSequenceNumber: 20,
        shareholderId: null,
        pseudonymisedAt: new Date('2027-03-01T09:00:00Z'),
        contentReproducible: false,
      },
    });
    expect(prisma.registerExtract.findFirst.mock.calls[0][0].where).toEqual({
      coopId: COOP,
      OR: [{ contentHash: 'b'.repeat(64) }, { originalContentHash: 'b'.repeat(64) }],
    });
  });

  it('reports the stored fingerprint of a pseudonymised extract as reproducible', async () => {
    const { service } = build(prismaStub(stored));
    const out = await service.verifyExtract(COOP, 'c'.repeat(64));
    expect(out.extract).toMatchObject({ id: 'ext-10', contentReproducible: true });
    expect(out.extract?.pseudonymisedAt).toEqual(new Date('2027-03-01T09:00:00Z'));
  });

  it('does not find a fingerprint from another coop', async () => {
    const { service, prisma } = build(prismaStub(stored));
    expect(await service.verifyExtract(OTHER_COOP, HASH)).toEqual({ found: false });
    expect(prisma.registerExtract.findFirst.mock.calls[0][0].where.coopId).toBe(OTHER_COOP);
  });
});
