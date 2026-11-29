import { RegisterSyncService } from './register-sync.service';

describe('RegisterSyncService.syncAfterOperation', () => {
  it('syncs each distinct member once with origin LIVE and never throws', async () => {
    const service = new RegisterSyncService({} as any, {} as any);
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
});
