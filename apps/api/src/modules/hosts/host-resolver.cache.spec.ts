import { HostResolverCache } from './host-resolver.cache';

const config = { get: () => undefined } as never;
const VALUE_KEY = 'host-resolve:v2:leden.alpha.be';
const GEN_KEY = 'host-resolve-gen:v1:leden.alpha.be';
const ALPHA = { coopSlug: 'alpha', kind: 'custom' } as const;

function memoryRedis() {
  const data = new Map<string, string>();
  return {
    data,
    mget: jest.fn(async (...keys: string[]) => keys.map((key) => data.get(key) ?? null)),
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
  it('stores a positive result with its generation for 60 s under the v2 key', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('leden.alpha.be', ALPHA, '0');
    expect(redis.set).toHaveBeenCalledWith(
      VALUE_KEY,
      '{"g":"0","r":{"coopSlug":"alpha","kind":"custom"}}',
      'EX',
      60,
    );
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: true, value: ALPHA });
  });

  it('stores a negative result with its generation for 15 s', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('nope.example.be', null, '0');
    expect(redis.set).toHaveBeenCalledWith(
      'host-resolve:v2:nope.example.be',
      '{"g":"0","r":null}',
      'EX',
      15,
    );
    await expect(cache.get('nope.example.be')).resolves.toEqual({ hit: true, value: null });
  });

  it('reads value and generation in one MGET', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.get('leden.alpha.be');
    expect(redis.mget).toHaveBeenCalledTimes(1);
    expect(redis.mget).toHaveBeenCalledWith(VALUE_KEY, GEN_KEY);
  });

  it('reports a miss with generation 0 for a host never invalidated', async () => {
    const cache = new HostResolverCache(config, memoryRedis() as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: '0' });
  });

  it('reports a miss with the stored generation when one exists', async () => {
    const redis = memoryRedis();
    redis.data.set(GEN_KEY, 'g-7');
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: 'g-7' });
  });

  it('treats a value tagged with another generation as a miss', async () => {
    const redis = memoryRedis();
    redis.data.set(GEN_KEY, 'g-2');
    redis.data.set(VALUE_KEY, '{"g":"g-1","r":{"coopSlug":"alpha","kind":"custom"}}');
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: 'g-2' });
  });

  it('writes nothing when the generation is unknown (null)', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('leden.alpha.be', ALPHA, null);
    await cache.set('leden.alpha.be', null, null);
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.data.size).toBe(0);
  });

  it('invalidates by writing a new generation for 24 h, then deleting the value', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.set('leden.alpha.be', ALPHA, '0');
    await cache.del(['leden.alpha.be']);
    expect(redis.set).toHaveBeenLastCalledWith(GEN_KEY, expect.any(String), 'EX', 86400);
    const generation = redis.data.get(GEN_KEY);
    expect(generation).toMatch(/^[0-9a-f-]{36}$/);
    expect(redis.del).toHaveBeenCalledWith(VALUE_KEY);
    expect(redis.data.has(VALUE_KEY)).toBe(false);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation });
  });

  it('gives each invalidation a new generation', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.del(['leden.alpha.be']);
    const first = redis.data.get(GEN_KEY);
    await cache.del(['leden.alpha.be']);
    expect(redis.data.get(GEN_KEY)).not.toBe(first);
  });

  it('invalidates every host in the list, and nothing for an empty list', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    await cache.del(['a.be', 'b.be']);
    expect(redis.data.has('host-resolve-gen:v1:a.be')).toBe(true);
    expect(redis.data.has('host-resolve-gen:v1:b.be')).toBe(true);
    expect(redis.del).toHaveBeenCalledWith('host-resolve:v2:a.be');
    expect(redis.del).toHaveBeenCalledWith('host-resolve:v2:b.be');
    redis.set.mockClear();
    redis.del.mockClear();
    await cache.del([]);
    expect(redis.set).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('keeps invalidating the other hosts when one host fails', async () => {
    const redis = memoryRedis();
    const realSet = redis.set.getMockImplementation()!;
    redis.set.mockImplementation(async (key: string, value: string) => {
      if (key === 'host-resolve-gen:v1:a.be') throw new Error('timeout');
      return realSet(key, value);
    });
    redis.del.mockImplementationOnce(async () => {
      throw new Error('timeout');
    });
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.del(['a.be', 'b.be'])).resolves.toBeUndefined();
    expect(redis.data.has('host-resolve-gen:v1:b.be')).toBe(true);
    expect(redis.del).toHaveBeenCalledWith('host-resolve:v2:b.be');
  });

  it('does not let a set that started before an invalidation write a hit (race)', async () => {
    const redis = memoryRedis();
    const cache = new HostResolverCache(config, redis as never);
    // Resolve: read the cache (miss, generation G0), then go to the database...
    const before = await cache.get('leden.alpha.be');
    expect(before).toEqual({ hit: false, generation: '0' });
    // ...an admin change invalidates the host while the database read is in flight...
    await cache.del(['leden.alpha.be']);
    // ...and the resolve then stores the result it read before the change.
    await cache.set('leden.alpha.be', ALPHA, before.hit ? null : before.generation);
    const after = await cache.get('leden.alpha.be');
    expect(after.hit).toBe(false);
    expect(after).toEqual({ hit: false, generation: redis.data.get(GEN_KEY) });
  });

  it.each([
    'not json',
    '{"g":"0"',
    'null',
    '"alpha"',
    '[]',
    '-',
    '',
    // The v1 payload shapes: no generation.
    '{"coopSlug":"alpha","kind":"custom"}',
    // Generation missing, empty or not a string.
    '{"r":{"coopSlug":"alpha","kind":"custom"}}',
    '{"g":"","r":{"coopSlug":"alpha","kind":"custom"}}',
    '{"g":0,"r":{"coopSlug":"alpha","kind":"custom"}}',
    '{"g":null,"r":null}',
    '{"g":["0"],"r":null}',
    // Result missing or invalid.
    '{"g":"0"}',
    '{"g":"0","r":"alpha"}',
    '{"g":"0","r":{"coopSlug":"Alpha","kind":"custom"}}',
    '{"g":"0","r":{"coopSlug":"al pha","kind":"custom"}}',
    '{"g":"0","r":{"coopSlug":"","kind":"alias"}}',
    '{"g":"0","r":{"coopSlug":"../x","kind":"alias"}}',
    '{"g":"0","r":{"coopSlug":"alpha","kind":"platform"}}',
    '{"g":"0","r":{"coopSlug":"alpha"}}',
    '{"g":"0","r":{"coopSlug":42,"kind":"custom"}}',
  ])('treats the corrupt value %p as a miss', async (raw) => {
    const redis = memoryRedis();
    redis.data.set(VALUE_KEY, raw);
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: '0' });
  });

  it('drops extra fields from a cached value', async () => {
    const redis = memoryRedis();
    redis.data.set(
      VALUE_KEY,
      '{"g":"0","x":1,"r":{"coopSlug":"alpha","kind":"alias","coopId":"x"}}',
    );
    const cache = new HostResolverCache(config, redis as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({
      hit: true,
      value: { coopSlug: 'alpha', kind: 'alias' },
    });
  });

  it('swallows every Redis error', async () => {
    const boom = () => {
      throw new Error('Connection is closed.');
    };
    const broken = {
      mget: jest.fn(boom),
      set: jest.fn().mockRejectedValue(new Error('timeout')),
      del: jest.fn().mockRejectedValue(new Error('timeout')),
    };
    const cache = new HostResolverCache(config, broken as never);
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: null });
    await expect(cache.set('leden.alpha.be', ALPHA, '0')).resolves.toBeUndefined();
    await expect(cache.set('leden.alpha.be', null, '0')).resolves.toBeUndefined();
    await expect(cache.del(['leden.alpha.be'])).resolves.toBeUndefined();
    expect(broken.set).toHaveBeenCalled();
    expect(broken.del).toHaveBeenCalled();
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
    await expect(cache.get('leden.alpha.be')).resolves.toEqual({ hit: false, generation: null });
    await expect(cache.set('leden.alpha.be', null, '0')).resolves.toBeUndefined();
    await expect(cache.del(['leden.alpha.be'])).resolves.toBeUndefined();
    await cache.onModuleDestroy();
  });
});
