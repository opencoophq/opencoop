import { LIVE_LOCK_TIMEOUT_MS, RegisterSyncService } from './register-sync.service';

/** A coop lookup that answers with the given initialisation marker. */
const initialisedPrisma = (marker: Date | null = new Date('2026-11-29T12:00:00.000Z')) => ({
  coop: { findUnique: jest.fn().mockResolvedValue({ registerInitialisedAt: marker }) },
});

describe('RegisterSyncService.syncAfterOperation', () => {
  it('syncs all distinct members in one call with origin LIVE and a bounded lock wait', async () => {
    const prisma = initialisedPrisma();
    const service = new RegisterSyncService(prisma as any, {} as any);
    const sync = jest.spyOn(service, 'syncShareholders').mockResolvedValue({
      coopId: 'c1',
      appended: 0,
      corrected: 0,
      lastSequenceNumber: 0,
      dryRun: false,
    });
    const perMember = jest.spyOn(service, 'syncShareholder');

    await expect(
      service.syncAfterOperation('c1', ['a', 'b', 'a', '', 'c']),
    ).resolves.toBeUndefined();

    expect(sync.mock.calls).toEqual([
      ['c1', ['a', 'b', 'c'], 'LIVE', { lockTimeoutMs: LIVE_LOCK_TIMEOUT_MS }],
    ]);
    expect(perMember).not.toHaveBeenCalled();
    expect(LIVE_LOCK_TIMEOUT_MS).toBe(5000);
  });

  it('passes a lock timeout override on, and never throws when the lock is not free', async () => {
    const prisma = initialisedPrisma();
    const service = new RegisterSyncService(prisma as any, {} as any);
    const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const sync = jest
      .spyOn(service, 'syncShareholders')
      .mockRejectedValue(new Error('canceling statement due to lock timeout'));

    await expect(
      service.syncAfterOperation('c1', ['a', 'b'], { lockTimeoutMs: 300 }),
    ).resolves.toBeUndefined();

    expect(sync.mock.calls).toEqual([['c1', ['a', 'b'], 'LIVE', { lockTimeoutMs: 300 }]]);
    // One log line with ids only: the whole batch was skipped.
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain('coop c1, shareholders a, b');
  });

  it('writes nothing for a coop without the initialisation marker, even with entries', async () => {
    const prisma = initialisedPrisma(null);
    const service = new RegisterSyncService(prisma as any, {} as any);
    const debug = jest.spyOn((service as any).logger, 'debug').mockImplementation(() => undefined);
    const syncCoop = jest.spyOn(service, 'syncCoop');
    const syncShareholder = jest.spyOn(service, 'syncShareholder');

    await expect(service.syncAfterOperation('c1', ['a'])).resolves.toBeUndefined();

    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { id: 'c1' },
      select: { registerInitialisedAt: true },
    });
    expect(syncCoop).not.toHaveBeenCalled();
    expect(syncShareholder).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('c1'));
  });

  it('writes nothing for an unknown coop', async () => {
    const prisma = { coop: { findUnique: jest.fn().mockResolvedValue(null) } };
    const service = new RegisterSyncService(prisma as any, {} as any);
    jest.spyOn((service as any).logger, 'debug').mockImplementation(() => undefined);
    const syncShareholder = jest.spyOn(service, 'syncShareholder');

    await expect(service.syncAfterOperation('c1', ['a'])).resolves.toBeUndefined();

    expect(syncShareholder).not.toHaveBeenCalled();
  });

  it('never throws when the initialisation check fails', async () => {
    const prisma = { coop: { findUnique: jest.fn().mockRejectedValue(new Error('db down')) } };
    const service = new RegisterSyncService(prisma as any, {} as any);
    const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const syncShareholder = jest.spyOn(service, 'syncShareholder');

    await expect(service.syncAfterOperation('c1', ['a'])).resolves.toBeUndefined();

    expect(syncShareholder).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('coop c1'));
  });

  it('does nothing for an empty id list', async () => {
    const prisma = initialisedPrisma();
    const service = new RegisterSyncService(prisma as any, {} as any);
    await service.syncAfterOperation('c1', []);
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
  });
});

describe('RegisterSyncService lock timeout', () => {
  /** A transaction that records its raw statements; the member is not in the coop. */
  function setup() {
    const statements: string[] = [];
    const tx = {
      $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        statements.push(`${strings.join('?')} <- ${JSON.stringify(values)}`);
        return 1;
      }),
      registerEntry: { findFirst: jest.fn().mockResolvedValue(null) },
      shareholder: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const service = new RegisterSyncService(prisma as any, {} as any);
    return { statements, prisma, service };
  }

  it('sets a transaction-local lock_timeout before it takes the coop lock', async () => {
    const { statements, service } = setup();
    await service.syncShareholder('c1', 'a', 'LIVE', { lockTimeoutMs: 300.9 });
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain("set_config('lock_timeout', ?, true)");
    expect(statements[0]).toContain('["300ms"]');
    expect(statements[1]).toContain('pg_advisory_xact_lock');
  });

  it('takes the coop lock once for all members of one call', async () => {
    const { statements, prisma, service } = setup();
    await service.syncShareholders('c1', ['a', 'b', 'c'], 'LIVE', { lockTimeoutMs: 300 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(statements.filter((st) => st.includes('pg_advisory_xact_lock'))).toHaveLength(1);
    expect(statements.filter((st) => st.includes('lock_timeout'))).toHaveLength(1);
  });

  it('sets no lock_timeout without the option: the sync waits for the lock', async () => {
    const { statements, service } = setup();
    await service.syncShareholder('c1', 'a', 'LIVE');
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain('pg_advisory_xact_lock');
  });

  it.each([0, -5, 0.4, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses lockTimeoutMs %p before it opens a transaction',
    async (lockTimeoutMs) => {
      const { prisma, service } = setup();
      await expect(service.syncCoop('c1', 'LIVE', { lockTimeoutMs })).rejects.toThrow(RangeError);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});
