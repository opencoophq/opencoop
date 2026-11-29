jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import { RegisterSyncScheduler } from './register-sync.scheduler';

const okReport = (coopId: string) => ({
  coopId,
  ok: true,
  expectedMembers: 1,
  registerMembers: 1,
  classes: [],
  mismatchedShareholderIds: [],
});

describe('RegisterSyncScheduler.nightlyTick', () => {
  it('syncs every coop with origin BACKFILL, then reconciles it', async () => {
    const order: string[] = [];
    const prisma = {
      coop: { findMany: jest.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]) },
    };
    const sync = {
      syncCoop: jest.fn(async (coopId: string, origin: string) => {
        order.push(`sync:${coopId}:${origin}`);
        return { coopId, appended: 0, corrected: 0, lastSequenceNumber: 0, dryRun: false };
      }),
      reconcile: jest.fn(async (coopId: string) => {
        order.push(`reconcile:${coopId}`);
        return okReport(coopId);
      }),
    };

    await new RegisterSyncScheduler(prisma as any, sync as any).nightlyTick();

    expect(order).toEqual(['sync:c1:BACKFILL', 'reconcile:c1', 'sync:c2:BACKFILL', 'reconcile:c2']);
    expect(sync.syncCoop).toHaveBeenCalledWith('c1', 'BACKFILL');
  });

  it('continues with the next coop when one fails, and logs mismatches', async () => {
    const prisma = {
      coop: { findMany: jest.fn().mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]) },
    };
    const sync = {
      syncCoop: jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({
        coopId: 'c2',
        appended: 1,
        corrected: 0,
        lastSequenceNumber: 1,
        dryRun: false,
      }),
      reconcile: jest.fn().mockResolvedValue({
        ...okReport('c2'),
        ok: false,
        mismatchedShareholderIds: ['sh1'],
      }),
    };
    const scheduler = new RegisterSyncScheduler(prisma as any, sync as any);
    const warn = jest.spyOn((scheduler as any).logger, 'warn').mockImplementation(() => undefined);
    const error = jest
      .spyOn((scheduler as any).logger, 'error')
      .mockImplementation(() => undefined);

    await scheduler.nightlyTick();

    expect(sync.syncCoop).toHaveBeenCalledTimes(2);
    expect(sync.reconcile).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('c1'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sh1'));
  });
});
