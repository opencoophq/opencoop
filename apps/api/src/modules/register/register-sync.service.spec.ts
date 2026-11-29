import { RegisterSyncService } from './register-sync.service';

describe('RegisterSyncService.syncAfterOperation', () => {
  it('syncs each distinct member once with origin LIVE and never throws', async () => {
    const prisma = { registerEntry: { findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) } };
    const service = new RegisterSyncService(prisma as any, {} as any);
    const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    const calls: string[] = [];
    jest.spyOn(service, 'syncShareholder').mockImplementation(async (coopId, id, origin) => {
      calls.push(`${coopId}:${id}:${origin}`);
      if (id === 'bad') throw new Error('trigger said no');
      return { coopId, appended: 0, corrected: 0, lastSequenceNumber: 0, dryRun: false };
    });

    await expect(
      service.syncAfterOperation('c1', ['a', 'bad', 'a', '', 'b']),
    ).resolves.toBeUndefined();

    expect(calls).toEqual(['c1:a:LIVE', 'c1:bad:LIVE', 'c1:b:LIVE']);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain('coop c1, shareholder bad');
  });

  it('backfills the whole coop instead when the coop has no entries yet', async () => {
    const prisma = { registerEntry: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new RegisterSyncService(prisma as any, {} as any);
    const syncCoop = jest.spyOn(service, 'syncCoop').mockResolvedValue({
      coopId: 'c1',
      appended: 7,
      corrected: 0,
      lastSequenceNumber: 7,
      dryRun: false,
    });
    const syncShareholder = jest.spyOn(service, 'syncShareholder');

    await service.syncAfterOperation('c1', ['a']);

    expect(prisma.registerEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'c1' } }),
    );
    expect(syncCoop).toHaveBeenCalledWith('c1', 'BACKFILL');
    expect(syncShareholder).not.toHaveBeenCalled();
  });

  it('does nothing for an empty id list', async () => {
    const prisma = { registerEntry: { findFirst: jest.fn() } };
    const service = new RegisterSyncService(prisma as any, {} as any);
    await service.syncAfterOperation('c1', []);
    expect(prisma.registerEntry.findFirst).not.toHaveBeenCalled();
  });
});
