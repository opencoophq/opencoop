import { HostCacheInvalidator, invalidateCustomDomainHosts } from './custom-domain-host-cache';

describe('invalidateCustomDomainHosts', () => {
  function recorder() {
    const calls: string[] = [];
    const invalidator: HostCacheInvalidator = {
      invalidateCoop: async (coopId) => {
        calls.push(`coop:${coopId}`);
      },
      invalidateHost: async (host) => {
        calls.push(`host:${host}`);
      },
    };
    return { calls, invalidator };
  }

  it('invalidates the coop first, then each previous host in order', async () => {
    const { calls, invalidator } = recorder();
    await invalidateCustomDomainHosts(invalidator, 'coop-1', [
      'old.example.be',
      'older.example.be',
    ]);
    expect(calls).toEqual(['coop:coop-1', 'host:old.example.be', 'host:older.example.be']);
  });

  it('invalidates only the coop when there are no previous hosts', async () => {
    const { calls, invalidator } = recorder();
    await invalidateCustomDomainHosts(invalidator, 'coop-1');
    expect(calls).toEqual(['coop:coop-1']);
  });

  it('propagates a failure', async () => {
    const invalidator: HostCacheInvalidator = {
      invalidateCoop: jest.fn().mockRejectedValue(new Error('db down')),
      invalidateHost: jest.fn(),
    };
    await expect(invalidateCustomDomainHosts(invalidator, 'coop-1', ['a.be'])).rejects.toThrow(
      'db down',
    );
    expect(invalidator.invalidateHost).not.toHaveBeenCalled();
  });
});
