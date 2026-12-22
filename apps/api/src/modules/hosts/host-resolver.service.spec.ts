import { PLATFORM_HOSTS } from '@opencoop/shared';
import type { AppUrlService } from '../../common/urls/app-url.service';
import { HostResolverCache } from './host-resolver.cache';
import { HostResolverService } from './host-resolver.service';
import { FakeHostCache } from '../../test-utils/fake-host-cache';
import { ENTITLEMENT, NOT_ENTITLED_STATES } from '../../test-utils/pro-entitlement';
import type { ProEntitlementCoop } from '../custom-domains/pro-entitlement';

type Status = 'NONE' | 'PENDING_DNS' | 'PENDING_CERT' | 'ACTIVE' | 'FAILED';
interface FakeCoop extends ProEntitlementCoop {
  id: string;
  slug: string;
  active: boolean;
  aliasEnabled: boolean;
  country: string | null;
  customDomain: string | null;
  customDomainStatus: Status;
}
interface FakeSlugRow {
  slug: string;
  coopId: string | null;
  retiredAt: Date | null;
}

function pick<T extends object>(row: T, select: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(select)) out[key] = (row as Record<string, unknown>)[key];
  return out;
}

/** A Prisma stand-in for the two models the resolver reads. Unique lookups only. */
function fakePrisma(coops: FakeCoop[], slugRows: FakeSlugRow[] = []) {
  const coopFindUnique = jest.fn(
    async ({
      where,
      select,
    }: {
      where: { id?: string; slug?: string; customDomain?: string };
      select: Record<string, unknown>;
    }) => {
      const keys = Object.keys(where);
      if (keys.length !== 1) throw new Error('findUnique needs exactly one unique key');
      const coop = coops.find((c) =>
        where.id !== undefined
          ? c.id === where.id
          : where.slug !== undefined
            ? c.slug === where.slug
            : c.customDomain === where.customDomain,
      );
      if (!coop) return null;
      const out = pick(coop, select);
      if (select.slugHistory) {
        out.slugHistory = slugRows
          .filter((row) => row.coopId === coop.id)
          .map((row) => ({ slug: row.slug }));
      }
      return out;
    },
  );
  const coopSlugFindUnique = jest.fn(
    async ({
      where,
      select,
    }: {
      where: { slug: string };
      select: { coop: { select: Record<string, unknown> } };
    }) => {
      const row = slugRows.find((r) => r.slug === where.slug);
      if (!row) return null;
      const coop = coops.find((c) => c.id === row.coopId);
      return { coop: coop ? pick(coop, select.coop.select) : null };
    },
  );
  return {
    coop: { findUnique: coopFindUnique },
    coopSlug: { findUnique: coopSlugFindUnique },
  };
}

function coop(overrides: Partial<FakeCoop> & { id: string; slug: string }): FakeCoop {
  return {
    active: true,
    aliasEnabled: false,
    ...ENTITLEMENT.pro,
    country: 'BE',
    customDomain: null,
    customDomainStatus: 'NONE',
    ...overrides,
  };
}

type AliasEnvironment = ReturnType<AppUrlService['aliasEnvironment']>;

/** An AppUrlService stand-in. `null` (dev, tests, CI) accepts both alias forms. */
function urlsFor(environment: AliasEnvironment = null) {
  return { aliasEnvironment: () => environment } as unknown as AppUrlService;
}

function setup(
  coops: FakeCoop[],
  slugRows: FakeSlugRow[] = [],
  environment: AliasEnvironment = null,
) {
  const prisma = fakePrisma(coops, slugRows);
  const cache = new FakeHostCache();
  const service = new HostResolverService(
    prisma as never,
    cache as unknown as HostResolverCache,
    urlsFor(environment),
  );
  const dbCalls = () =>
    prisma.coop.findUnique.mock.calls.length + prisma.coopSlug.findUnique.mock.calls.length;
  return { prisma, cache, service, dbCalls };
}

const COOP_A = coop({
  id: 'coop-a',
  slug: 'alpha',
  customDomain: 'leden.alpha.be',
  customDomainStatus: 'ACTIVE',
});
const COOP_B = coop({
  id: 'coop-b',
  slug: 'bravo',
  customDomain: 'leden.bravo.be',
  customDomainStatus: 'ACTIVE',
});

describe('HostResolverService', () => {
  describe('custom domains', () => {
    it('resolves an ACTIVE custom domain to its coop', async () => {
      const { service } = setup([COOP_A]);
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
    });

    it('never returns coop B for coop A host (exact match, normalised lookup)', async () => {
      const { service, prisma } = setup([COOP_A, COOP_B]);
      await expect(service.resolve('LEDEN.ALPHA.BE:443')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
      await expect(service.resolve('leden.bravo.be')).resolves.toEqual({
        coopSlug: 'bravo',
        kind: 'custom',
      });
      expect(prisma.coop.findUnique.mock.calls.map(([arg]) => arg.where)).toEqual([
        { customDomain: 'leden.alpha.be' },
        { customDomain: 'leden.bravo.be' },
      ]);
    });

    it('keeps tenants apart when the hosts are swapped', async () => {
      const swappedA = { ...COOP_A, customDomain: 'leden.bravo.be' };
      const swappedB = { ...COOP_B, customDomain: 'leden.alpha.be' };
      const { service } = setup([swappedA, swappedB]);
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'bravo',
        kind: 'custom',
      });
      await expect(service.resolve('leden.bravo.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
    });

    it('does not match a parent or child of a stored host', async () => {
      const { service } = setup([COOP_A]);
      await expect(service.resolve('alpha.be')).resolves.toBeNull();
      await expect(service.resolve('x.leden.alpha.be')).resolves.toBeNull();
    });

    it.each(['PENDING_DNS', 'PENDING_CERT', 'FAILED', 'NONE'] as const)(
      'returns null for status %s',
      async (status) => {
        const { service } = setup([{ ...COOP_A, customDomainStatus: status }]);
        await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
      },
    );

    it.each(['ESSENTIALS', 'FREE'] as const)(
      'returns null for an ACTIVE custom domain on a %s coop',
      async (plan) => {
        const { service } = setup([{ ...COOP_A, plan }, COOP_B]);
        await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
        // The Pro tenant is unaffected.
        await expect(service.resolve('leden.bravo.be')).resolves.toEqual({
          coopSlug: 'bravo',
          kind: 'custom',
        });
      },
    );

    it('resolves an ACTIVE custom domain on a PROFESSIONAL coop', async () => {
      const { service } = setup([{ ...COOP_A, plan: 'PROFESSIONAL' }]);
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
    });

    it.each(NOT_ENTITLED_STATES)(
      'returns null for an ACTIVE custom domain on a coop on %s',
      async (state) => {
        const { service } = setup([{ ...COOP_A, ...ENTITLEMENT[state] }]);
        await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
      },
    );

    it.each(['proInvoiced', 'proTrialRunning'] as const)(
      'resolves an ACTIVE custom domain on a coop on %s',
      async (state) => {
        const { service } = setup([{ ...COOP_A, ...ENTITLEMENT[state] }]);
        await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
          coopSlug: 'alpha',
          kind: 'custom',
        });
      },
    );

    it('returns null for an inactive coop', async () => {
      const { service } = setup([{ ...COOP_A, active: false }]);
      await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
    });

    it('returns null for a removed host (no row)', async () => {
      const { service } = setup([{ ...COOP_A, customDomain: null }]);
      await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
    });

    it.each(['LEDEN.Alpha.BE', 'leden.alpha.be.', 'leden.alpha.be:8443', ' leden.alpha.be '])(
      'normalises %p to the stored host',
      async (raw) => {
        const { service, prisma } = setup([COOP_A]);
        await expect(service.resolve(raw)).resolves.toEqual({
          coopSlug: 'alpha',
          kind: 'custom',
        });
        expect(prisma.coop.findUnique).toHaveBeenCalledWith(
          expect.objectContaining({ where: { customDomain: 'leden.alpha.be' } }),
        );
      },
    );

    it('matches a punycode host stored as punycode', async () => {
      const { service } = setup([{ ...COOP_A, customDomain: 'leden.xn--cop-wra.be' }]);
      await expect(service.resolve('LEDEN.XN--COP-WRA.BE')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
    });

    it.each([
      'leden.coöp.be', // raw Unicode
      'leden.alpha.beK', // Kelvin sign
      'le_den.alpha.be',
      'user@leden.alpha.be',
      '127.0.0.1',
      '[::1]',
      '10.0.0.1:3001',
      '',
      '   ',
      'leden.alpha.be:abc',
      'leden..alpha.be',
    ])('rejects %p without a cache or DB call', async (raw) => {
      const { service, cache, dbCalls } = setup([COOP_A]);
      await expect(service.resolve(raw)).resolves.toBeNull();
      expect(dbCalls()).toBe(0);
      expect(cache.get).not.toHaveBeenCalled();
      expect(cache.set).not.toHaveBeenCalled();
    });

    it.each([undefined, null, 42, ['leden.alpha.be'], { host: 'leden.alpha.be' }])(
      'rejects the non-string %p',
      async (raw) => {
        const { service, dbCalls } = setup([COOP_A]);
        await expect(service.resolve(raw)).resolves.toBeNull();
        expect(dbCalls()).toBe(0);
      },
    );
  });

  describe('platform hosts', () => {
    it.each([...PLATFORM_HOSTS])('%s is never a tenant and is never looked up', async (host) => {
      // A row claiming the platform host must not matter.
      const { service, cache, dbCalls } = setup([
        { ...COOP_A, customDomain: host },
        coop({ id: 'c', slug: host.split('.')[0], aliasEnabled: true }),
      ]);
      await expect(service.resolve(host)).resolves.toBeNull();
      await expect(service.resolve(`${host.toUpperCase()}.:443`)).resolves.toBeNull();
      expect(dbCalls()).toBe(0);
      expect(cache.get).not.toHaveBeenCalled();
    });
  });

  describe('aliases', () => {
    const ALIAS = coop({ id: 'coop-c', slug: 'charlie', aliasEnabled: true });
    const NL_ALIAS = coop({ id: 'coop-n', slug: 'november', aliasEnabled: true, country: 'NL' });

    it.each(['charlie.opencoop.be', 'acc-charlie.opencoop.be', 'Charlie.OpenCoop.BE.'])(
      'resolves %s for a BE coop',
      async (host) => {
        const { service } = setup([ALIAS]);
        await expect(service.resolve(host)).resolves.toEqual({
          coopSlug: 'charlie',
          kind: 'alias',
        });
      },
    );

    it.each(['charlie.opencoop.eu', 'acc-charlie.opencoop.eu'])(
      'returns null for %s: a BE coop has no alias on opencoop.eu',
      async (host) => {
        const { service } = setup([ALIAS]);
        await expect(service.resolve(host)).resolves.toBeNull();
      },
    );

    it.each(['november.opencoop.eu', 'acc-november.opencoop.eu'])(
      'resolves %s for an NL coop',
      async (host) => {
        const { service } = setup([NL_ALIAS]);
        await expect(service.resolve(host)).resolves.toEqual({
          coopSlug: 'november',
          kind: 'alias',
        });
      },
    );

    it.each(['november.opencoop.be', 'acc-november.opencoop.be'])(
      'returns null for %s: an NL coop has no alias on opencoop.be',
      async (host) => {
        const { service } = setup([NL_ALIAS]);
        await expect(service.resolve(host)).resolves.toBeNull();
      },
    );

    it.each([null, '', 'XX', 'Belgium'])('treats country %p as BE', async (country) => {
      const { service } = setup([{ ...ALIAS, country }]);
      await expect(service.resolve('charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('acc-charlie.opencoop.eu')).resolves.toBeNull();
    });

    it.each(['ESSENTIALS', 'FREE'] as const)(
      'returns null for a downgraded %s coop that kept aliasEnabled',
      async (plan) => {
        const { service } = setup([{ ...ALIAS, plan }]);
        await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
        await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toBeNull();
      },
    );

    it.each(['proLapsed', 'proCanceled', 'proTrialExpired', 'essentialsTrial'] as const)(
      'returns null for an alias on a coop on %s that kept aliasEnabled',
      async (state) => {
        const { service } = setup([{ ...ALIAS, ...ENTITLEMENT[state] }]);
        await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
        await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toBeNull();
      },
    );

    it('returns null when aliasEnabled is false', async () => {
      const { service } = setup([{ ...ALIAS, aliasEnabled: false }]);
      await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
      await expect(service.resolve('acc-charlie.opencoop.eu')).resolves.toBeNull();
    });

    it('returns null for an inactive coop', async () => {
      const { service } = setup([{ ...ALIAS, active: false }]);
      await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
    });

    it('returns null for an unknown slug', async () => {
      const { service } = setup([ALIAS]);
      await expect(service.resolve('delta.opencoop.be')).resolves.toBeNull();
    });

    it('resolves a retired slug to the coop current slug', async () => {
      const { service } = setup(
        [ALIAS],
        [
          { slug: 'charlie', coopId: 'coop-c', retiredAt: null },
          { slug: 'old-charlie', coopId: 'coop-c', retiredAt: new Date('2026-01-01') },
        ],
      );
      await expect(service.resolve('old-charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('acc-old-charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('old-charlie.opencoop.eu')).resolves.toBeNull();
      await expect(service.resolve('acc-old-charlie.opencoop.eu')).resolves.toBeNull();
    });

    it('takes the zone of a retired slug from the current coop', async () => {
      const { service } = setup(
        [{ ...ALIAS, country: 'NL' }],
        [{ slug: 'old-charlie', coopId: 'coop-c', retiredAt: new Date('2026-01-01') }],
      );
      await expect(service.resolve('old-charlie.opencoop.eu')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('acc-old-charlie.opencoop.eu')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('old-charlie.opencoop.be')).resolves.toBeNull();
    });

    it('returns null for a retired slug whose coop was downgraded', async () => {
      const { service } = setup(
        [{ ...ALIAS, plan: 'ESSENTIALS' }],
        [{ slug: 'old-charlie', coopId: 'coop-c', retiredAt: new Date('2026-01-01') }],
      );
      await expect(service.resolve('old-charlie.opencoop.be')).resolves.toBeNull();
    });

    it('returns null for a retired slug whose coop has aliasEnabled false', async () => {
      const { service } = setup(
        [{ ...ALIAS, aliasEnabled: false }],
        [{ slug: 'old-charlie', coopId: 'coop-c', retiredAt: new Date('2026-01-01') }],
      );
      await expect(service.resolve('old-charlie.opencoop.be')).resolves.toBeNull();
    });

    it('returns null for a retired slug whose coop is gone', async () => {
      const { service } = setup(
        [],
        [{ slug: 'old-charlie', coopId: null, retiredAt: new Date('2026-01-01') }],
      );
      await expect(service.resolve('old-charlie.opencoop.be')).resolves.toBeNull();
    });

    it.each([
      'a.b.opencoop.be',
      'charlie.acc.opencoop.be',
      '-charlie.opencoop.be',
      'acc-.opencoop.eu',
    ])('returns null for %s without a DB call', async (host) => {
      const { service, dbCalls } = setup([ALIAS]);
      await expect(service.resolve(host)).resolves.toBeNull();
      expect(dbCalls()).toBe(0);
    });

    it('never looks up a host under the platform zones as a custom domain', async () => {
      const { service, prisma } = setup([
        coop({
          id: 'evil',
          slug: 'evil',
          customDomain: 'charlie.opencoop.be',
          customDomainStatus: 'ACTIVE',
        }),
        coop({
          id: 'evil2',
          slug: 'evil2',
          customDomain: 'x.y.opencoop.eu',
          customDomainStatus: 'ACTIVE',
        }),
      ]);
      await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
      await expect(service.resolve('x.y.opencoop.eu')).resolves.toBeNull();
      for (const [arg] of prisma.coop.findUnique.mock.calls) {
        expect(arg.where).not.toHaveProperty('customDomain');
      }
    });

    it('does not treat a lookalike zone as an alias', async () => {
      const { service, prisma } = setup([ALIAS]);
      await expect(service.resolve('charlie.opencoop.be.evil.com')).resolves.toBeNull();
      await expect(service.resolve('charlie-opencoop.be')).resolves.toBeNull();
      expect(prisma.coopSlug.findUnique).not.toHaveBeenCalled();
      expect(prisma.coop.findUnique.mock.calls.map(([arg]) => arg.where)).toEqual([
        { customDomain: 'charlie.opencoop.be.evil.com' },
        { customDomain: 'charlie-opencoop.be' },
      ]);
    });
  });

  describe('alias environment (acc vs prod)', () => {
    const CHARLIE = coop({ id: 'coop-c', slug: 'charlie', aliasEnabled: true });
    const LEGACY = coop({ id: 'coop-l', slug: 'legacy', aliasEnabled: true });
    const ACC_LEGACY = coop({ id: 'coop-al', slug: 'acc-legacy', aliasEnabled: true });

    it('on prod resolves <slug>. and refuses acc-<slug>.', async () => {
      const { service } = setup([CHARLIE], [], 'prod');
      await expect(service.resolve('charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toBeNull();
    });

    it('on acc resolves acc-<slug>. and refuses <slug>.', async () => {
      const { service } = setup([CHARLIE], [], 'acc');
      await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
    });

    it('applies the same rule on opencoop.eu', async () => {
      const nl = coop({ id: 'coop-n', slug: 'november', aliasEnabled: true, country: 'NL' });
      const prod = setup([nl], [], 'prod').service;
      await expect(prod.resolve('november.opencoop.eu')).resolves.toEqual({
        coopSlug: 'november',
        kind: 'alias',
      });
      await expect(prod.resolve('acc-november.opencoop.eu')).resolves.toBeNull();
      const acc = setup([nl], [], 'acc').service;
      await expect(acc.resolve('acc-november.opencoop.eu')).resolves.toEqual({
        coopSlug: 'november',
        kind: 'alias',
      });
      await expect(acc.resolve('november.opencoop.eu')).resolves.toBeNull();
    });

    it('on prod gives a legacy acc- slug no alias, and never returns another coop', async () => {
      const { service, prisma, dbCalls } = setup([LEGACY, ACC_LEGACY], [], 'prod');
      await expect(service.resolve('acc-legacy.opencoop.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(0);
      expect(prisma.coop.findUnique).not.toHaveBeenCalled();
    });

    it('on prod refuses a legacy acc- slug even when no coop owns the shorter slug', async () => {
      const { service } = setup([ACC_LEGACY], [], 'prod');
      await expect(service.resolve('acc-legacy.opencoop.be')).resolves.toBeNull();
    });

    it('on acc reads acc-<slug>. as coop <slug>, never as a coop named acc-<slug>', async () => {
      const { service, prisma } = setup([LEGACY, ACC_LEGACY], [], 'acc');
      await expect(service.resolve('acc-legacy.opencoop.be')).resolves.toEqual({
        coopSlug: 'legacy',
        kind: 'alias',
      });
      expect(prisma.coop.findUnique.mock.calls.map(([arg]) => arg.where)).toEqual([
        { slug: 'legacy' },
      ]);
    });

    it('with no environment (dev, tests) resolves both forms', async () => {
      const { service } = setup([CHARLIE]);
      await expect(service.resolve('charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
    });

    it('reads the environment on every resolve', async () => {
      const prisma = fakePrisma([CHARLIE]);
      let environment: AliasEnvironment = 'acc';
      const urls = { aliasEnvironment: () => environment } as unknown as AppUrlService;
      const service = new HostResolverService(
        prisma as never,
        new FakeHostCache() as unknown as HostResolverCache,
        urls,
      );
      await expect(service.resolve('acc-charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
      environment = 'prod';
      await expect(service.resolve('charlie.opencoop.be')).resolves.toEqual({
        coopSlug: 'charlie',
        kind: 'alias',
      });
    });

    it('does not touch custom domains', async () => {
      for (const environment of ['prod', 'acc'] as const) {
        const { service } = setup([COOP_A], [], environment);
        await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
          coopSlug: 'alpha',
          kind: 'custom',
        });
      }
    });
  });

  describe('cache', () => {
    it('returns a cached result without a DB call', async () => {
      const { service, cache, dbCalls } = setup([]);
      cache.store.set('leden.alpha.be', { value: { coopSlug: 'alpha', kind: 'custom' }, ttl: 60 });
      await expect(service.resolve('LEDEN.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
      expect(dbCalls()).toBe(0);
    });

    it('returns a cached negative without a DB call', async () => {
      const { service, cache, dbCalls } = setup([COOP_A]);
      cache.store.set('leden.alpha.be', { value: null, ttl: 15 });
      await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(0);
    });

    it('stores a positive result for 60 s after a miss, then hits', async () => {
      const { service, cache, dbCalls } = setup([COOP_A]);
      await service.resolve('leden.alpha.be');
      expect(cache.set).toHaveBeenCalledWith(
        'leden.alpha.be',
        { coopSlug: 'alpha', kind: 'custom' },
        '0',
      );
      expect(cache.store.get('leden.alpha.be')?.ttl).toBe(60);
      await service.resolve('leden.alpha.be');
      expect(dbCalls()).toBe(1);
    });

    it('stores a negative result for 15 s', async () => {
      const { service, cache } = setup([]);
      await service.resolve('unknown.example.be');
      expect(cache.set).toHaveBeenCalledWith('unknown.example.be', null, '0');
      expect(cache.store.get('unknown.example.be')).toEqual({
        value: null,
        ttl: 15,
        generation: '0',
      });
    });

    it('falls back to the DB when the cache fails, and stays correct', async () => {
      const { service, cache, dbCalls } = setup([COOP_A, COOP_B]);
      cache.failing = true;
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
      await expect(service.resolve('leden.bravo.be')).resolves.toEqual({
        coopSlug: 'bravo',
        kind: 'custom',
      });
      await expect(service.resolve('nope.example.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(3);
    });

    it('stays correct with a real HostResolverCache whose Redis throws', async () => {
      const prisma = fakePrisma([COOP_A]);
      const broken = {
        mget: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
        del: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      };
      const cache = new HostResolverCache({ get: () => undefined } as never, broken as never);
      const service = new HostResolverService(prisma as never, cache, urlsFor());
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
      expect(broken.mget).toHaveBeenCalled();
      expect(broken.set).not.toHaveBeenCalled();
      await expect(service.invalidateCoop('coop-a')).resolves.toBeUndefined();
    });
  });

  describe('invalidation', () => {
    it('invalidateHost deletes the normalised key', async () => {
      const { service, cache } = setup([]);
      await service.invalidateHost('LEDEN.Alpha.be.:443');
      expect(cache.deleted).toEqual(['leden.alpha.be']);
    });

    it('invalidateHost ignores an invalid host', async () => {
      const { service, cache } = setup([]);
      await service.invalidateHost('user@x');
      expect(cache.del).not.toHaveBeenCalled();
    });

    it('invalidateCoop deletes the custom host and every alias host of every slug', async () => {
      const { service, cache } = setup(
        [{ ...COOP_A, aliasEnabled: true }],
        [
          { slug: 'alpha', coopId: 'coop-a', retiredAt: null },
          { slug: 'old-alpha', coopId: 'coop-a', retiredAt: new Date('2026-01-01') },
        ],
      );
      await service.invalidateCoop('coop-a');
      expect([...cache.deleted].sort()).toEqual(
        [
          'leden.alpha.be',
          'alpha.opencoop.be',
          'alpha.opencoop.eu',
          'acc-alpha.opencoop.be',
          'acc-alpha.opencoop.eu',
          'old-alpha.opencoop.be',
          'old-alpha.opencoop.eu',
          'acc-old-alpha.opencoop.be',
          'acc-old-alpha.opencoop.eu',
        ].sort(),
      );
    });

    it('invalidateCoop makes the next resolve read the DB again', async () => {
      const coops = [{ ...COOP_A }];
      const { service, dbCalls } = setup(coops);
      await service.resolve('leden.alpha.be');
      coops[0].customDomainStatus = 'FAILED';
      await expect(service.resolve('leden.alpha.be')).resolves.toEqual({
        coopSlug: 'alpha',
        kind: 'custom',
      });
      await service.invalidateCoop('coop-a');
      await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(3);
    });

    /** A coop.findUnique that holds the next lookup by `where` key until released. */
    function holdNextLookup(prisma: ReturnType<typeof fakePrisma>, key: 'customDomain' | 'slug') {
      const real = prisma.coop.findUnique.getMockImplementation()!;
      let release!: () => void;
      let started!: () => void;
      const reading = new Promise<void>((resolve) => (started = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      prisma.coop.findUnique.mockImplementationOnce(async (arg) => {
        // Read the row now (the old state), return it only once released.
        const row = await real(arg);
        expect(Object.keys(arg.where)).toEqual([key]);
        started();
        await gate;
        return row;
      });
      return { reading, release };
    }

    it('an invalidation during a DB read is not undone by that resolve (custom domain)', async () => {
      const coops = [{ ...COOP_A }];
      const { service, prisma, dbCalls } = setup(coops);
      const { reading, release } = holdNextLookup(prisma, 'customDomain');
      const first = service.resolve('leden.alpha.be');
      await reading;
      coops[0].customDomainStatus = 'FAILED';
      await service.invalidateCoop('coop-a');
      release();
      // The first resolve read the row before the change; it still returns that answer.
      await expect(first).resolves.toEqual({ coopSlug: 'alpha', kind: 'custom' });
      const before = dbCalls();
      await expect(service.resolve('leden.alpha.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(before + 1);
    });

    it('an invalidation during a DB read is not undone by that resolve (alias toggle)', async () => {
      const coops = [coop({ id: 'coop-c', slug: 'charlie', aliasEnabled: true })];
      const { service, prisma, dbCalls } = setup(coops);
      const { reading, release } = holdNextLookup(prisma, 'slug');
      const first = service.resolve('charlie.opencoop.be');
      await reading;
      coops[0].aliasEnabled = false;
      await service.invalidateCoop('coop-c');
      release();
      await expect(first).resolves.toEqual({ coopSlug: 'charlie', kind: 'alias' });
      const before = dbCalls();
      await expect(service.resolve('charlie.opencoop.be')).resolves.toBeNull();
      expect(dbCalls()).toBe(before + 1);
    });

    it('invalidateCoop does nothing for an unknown coop', async () => {
      const { service, cache } = setup([]);
      await service.invalidateCoop('missing');
      expect(cache.del).not.toHaveBeenCalled();
    });
  });
});
