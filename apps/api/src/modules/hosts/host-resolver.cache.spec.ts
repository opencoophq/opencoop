import { HostResolverCache } from './host-resolver.cache';

const config = { get: () => undefined } as never;

function memoryRedis() {
  const data = new Map<string, string>();
  return {
    data,
    get: jest.fn(async (key: string) => data.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
      return 'OK';
    }),
    del: jest.fn(async (...keys: string[]) => {
      let n = 0;
      for (const key of keys) if (data.delete(key)) n += 1;
      return n;
    }),
  };
}

describe('HostResolverCache', () => {
  it('stores a positive result as JSON for 60 s under the v1 key', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('leden.alpha.be', { coopSlug: 'alpha', kind: 'custom' });
    expect(redis.set).toHaveBeenCalledWith(
      'host-resolve:v1:leden.alpha.be',
      '{"coopSlug":"alpha","kind":"custom"}',
      'EX',
      60,
    );
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({
      hit: true,
      value: { coopSlug: 'alpha', kind: 'custom' },
    });
  });

  it('stores a negative result as the sentinel for 15 s', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('nope.example.be', null);
    expect(redis.set).toHaveBeenCalledWith('host-resolve:v1:nope.example.be', '-', 'EX', 15);
    await expect(cache.get('nope.example.be')).resolves.toEqual({ hit: true, value: null });
  });

  it('reports a miss for an absent key', async () => {
    const cache = new HostResolverCache(config, memoryRedis() as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false });
  });

  it.each([
    'not json',
    '{"coopSlug":"alpha"',
    'null',
    '"alpha"',
    '[]',
    '{"coopSlug":"Alpha","kind":"custom"}',
    '{"coopSlug":"al pha","kind":"custom"}',
    '{"coopSlug":"","kind":"alias"}',
    '{"coopSlug":"../x","kind":"alias"}',
    '{"coopSlug":"alpha","kind":"platform"}',
    '{"coopSlug":"alpha"}',
    '{"coopSlug":42,"kind":"custom"}',
    '',
  ])('treats the corrupt value %p as a miss', async (raw) => {
    const redis = memoryRedis();
    redis.data.set('host-resolve:v1:leden.alpha.be', raw);
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false });
  });

  it('drops extra fields from a cached value', async () => {
    const redis = memoryRedis();
    redis.data.set(
      'host-resolve:v1:leden.alpha.be',
      '{"coopSlug":"alpha","kind":"alias","coopId":"x"}',
    );
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({
      hit: true,
      value: { coopSlug: 'alpha', kind: 'alias' },
    });
  });

  it('deletes all keys in one call, and nothing for an empty list', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.del(['a.be', 'b.be']);
    expect(redis.del).toHaveBeenCalledWith('host-resolve:v1:a.be', 'host-resolve:v1:b.be');
    redis.del.mockClear();
    await cache.del([]);
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('swallows every Redis error', async () => {
    const boom = () => {
      throw new Error('Connection is closed.');
    };
    const broken = {
      get: jest.fn(boom),
      set: jest.fn().mockRejectedValue(new Error('timeout')),
      del: jest.fn().mockRejectedValue(new Error('timeout')),
    };
    const cache = new HostResolverCache(config, broken as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false });
    await expect(
      cache.set('leden.alpha.be', { coopSlug: 'alpha', kind: 'custom' }),
    ).resolves.toBeUndefined();
    await expect(cache.set('leden.alpha.be', null)).resolves.toBeUndefined();
    await expect(cache.del(['leden.alpha.be'])).resolves.toBeUndefined();
  });

  it('does not connect or quit an injected client', async () => {
    const redis = { ...memoryRedis(), connect: jest.fn(), quit: jest.fn() };
    const cache = new HostResolverCache(config, redis as never);
    cache.onModuleInit();
    await cache.onModuleDestroy();
    expect(redis.connect).not.toHaveBeenCalled();
    expect(redis.quit).not.toHaveBeenCalled();
  });

  it('builds its own lazy client that fails closed when Redis is unreachable', async () => {
    // Port 1 refuses connections; nothing is listening there.
    const cache = new HostResolverCache({ get: () => 'redis://127.0.0.1:1' } as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false });
    await expect(cache.set('leden.alpha.be', null)).resolves.toBeUndefined();
    await cache.onModuleDestroy();
  });
});
