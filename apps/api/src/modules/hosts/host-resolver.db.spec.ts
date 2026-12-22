import { PrismaClient, type SubscriptionStatus } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';
import { FakeHostCache } from '../../test-utils/fake-host-cache';
import type { AppUrlService } from '../../common/urls/app-url.service';
import { HostResolverCache } from './host-resolver.cache';
import { HostResolverService } from './host-resolver.service';

/**
 * Cross-tenant checks against the real schema (unique index on customDomain, the
 * CustomDomainStatus enum, coop_slugs). The cache is in memory so Redis is not needed.
 */
describeDb('HostResolverService (database)', () => {
  let prisma: PrismaClient;
  let cache: FakeHostCache;
  let service: HostResolverService;
  let coopA: { id: string; slug: string };
  let coopB: { id: string; slug: string };
  let hostA: string;
  let hostB: string;

  beforeAll(async () => {
    prisma = createTestPrisma();
    const a = await createTestCoop(prisma);
    const b = await createTestCoop(prisma);
    coopA = { id: a.id, slug: a.slug };
    coopB = { id: b.id, slug: b.slug };
    // Unique per run, so a leftover row from an aborted run cannot collide.
    hostA = `leden.${a.slug}.example.be`;
    hostB = `leden.${b.slug}.example.be`;
  });

  beforeEach(async () => {
    cache = new FakeHostCache();
    // No alias environment: both alias forms resolve, as in dev and CI.
    const urls = { aliasEnvironment: () => null } as unknown as AppUrlService;
    service = new HostResolverService(prisma as never, cache as unknown as HostResolverCache, urls);
    await prisma.coop.update({
      where: { id: coopA.id },
      data: {
        customDomain: hostA,
        customDomainStatus: 'ACTIVE',
        aliasEnabled: false,
        active: true,
        plan: 'PROFESSIONAL',
        billingMode: 'STRIPE',
        trialEndsAt: null,
        country: 'BE',
      },
    });
    await prisma.coop.update({
      where: { id: coopB.id },
      data: {
        customDomain: hostB,
        customDomainStatus: 'ACTIVE',
        aliasEnabled: false,
        active: true,
        plan: 'PROFESSIONAL',
        billingMode: 'STRIPE',
        trialEndsAt: null,
        country: 'BE',
      },
    });
    // isProEntitled needs good billing standing: an ACTIVE subscription.
    for (const coop of [coopA, coopB]) await setSubscription(coop.id, 'ACTIVE');
  });

  async function setSubscription(coopId: string, status: SubscriptionStatus) {
    await prisma.subscription.upsert({
      where: { coopId },
      create: { coopId, stripeCustomerId: `cus_${coopId}`, status },
      update: { status },
    });
  }

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it("resolves each coop's custom host to that coop only", async () => {
    await expect(service.resolve(hostA)).resolves.toEqual({
      coopSlug: coopA.slug,
      kind: 'custom',
    });
    await expect(service.resolve(hostB.toUpperCase())).resolves.toEqual({
      coopSlug: coopB.slug,
      kind: 'custom',
    });
    await expect(service.resolve(`x.${hostA}`)).resolves.toBeNull();
  });

  it.each(['NONE', 'PENDING_DNS', 'PENDING_CERT', 'FAILED'] as const)(
    'returns null for status %s',
    async (status) => {
      await prisma.coop.update({ where: { id: coopA.id }, data: { customDomainStatus: status } });
      await expect(service.resolve(hostA)).resolves.toBeNull();
      // The other tenant is unaffected.
      await expect(service.resolve(hostB)).resolves.toEqual({
        coopSlug: coopB.slug,
        kind: 'custom',
      });
    },
  );

  it.each(['ESSENTIALS', 'FREE'] as const)(
    'returns null for an ACTIVE custom domain on a %s coop',
    async (plan) => {
      await prisma.coop.update({ where: { id: coopA.id }, data: { plan } });
      await expect(service.resolve(hostA)).resolves.toBeNull();
      await expect(service.resolve(hostB)).resolves.toEqual({
        coopSlug: coopB.slug,
        kind: 'custom',
      });
    },
  );

  it.each(['PAST_DUE', 'CANCELED', 'UNPAID'] as const)(
    'returns null for an ACTIVE custom domain on a PROFESSIONAL coop with subscription %s',
    async (status) => {
      await setSubscription(coopA.id, status);
      await expect(service.resolve(hostA)).resolves.toBeNull();
      await expect(service.resolve(hostB)).resolves.toEqual({
        coopSlug: coopB.slug,
        kind: 'custom',
      });
    },
  );

  it('returns null for a PROFESSIONAL coop whose trial ended unpaid', async () => {
    await setSubscription(coopA.id, 'TRIALING');
    await prisma.coop.update({
      where: { id: coopA.id },
      data: { trialEndsAt: new Date(Date.now() - 60_000) },
    });
    await expect(service.resolve(hostA)).resolves.toBeNull();
  });

  it('resolves an invoiced PROFESSIONAL coop without a subscription', async () => {
    await prisma.subscription.delete({ where: { coopId: coopA.id } });
    await prisma.coop.update({ where: { id: coopA.id }, data: { billingMode: 'INVOICE' } });
    await expect(service.resolve(hostA)).resolves.toEqual({
      coopSlug: coopA.slug,
      kind: 'custom',
    });
  });

  it('resolves an ACTIVE custom domain on a PROFESSIONAL coop', async () => {
    await expect(service.resolve(hostA)).resolves.toEqual({
      coopSlug: coopA.slug,
      kind: 'custom',
    });
  });

  it('returns null for an inactive coop', async () => {
    await prisma.coop.update({ where: { id: coopA.id }, data: { active: false } });
    await expect(service.resolve(hostA)).resolves.toBeNull();
  });

  it('stops resolving a removed host after invalidation', async () => {
    await expect(service.resolve(hostA)).resolves.not.toBeNull();
    await prisma.coop.update({
      where: { id: coopA.id },
      data: { customDomain: null, customDomainStatus: 'NONE' },
    });
    // invalidateCoop no longer sees the host on the row, so the caller drops it too.
    await service.invalidateCoop(coopA.id);
    await service.invalidateHost(hostA);
    await expect(service.resolve(hostA)).resolves.toBeNull();
  });

  it('resolves a BE alias on opencoop.be, plain and acc-, only while aliasEnabled', async () => {
    const hosts = [`${coopA.slug}.opencoop.be`, `acc-${coopA.slug}.opencoop.be`];
    const otherZone = [`${coopA.slug}.opencoop.eu`, `acc-${coopA.slug}.opencoop.eu`];
    for (const host of [...hosts, ...otherZone]) {
      await expect(service.resolve(host)).resolves.toBeNull();
    }

    await prisma.coop.update({ where: { id: coopA.id }, data: { aliasEnabled: true } });
    await service.invalidateCoop(coopA.id);
    for (const host of hosts) {
      await expect(service.resolve(host)).resolves.toEqual({
        coopSlug: coopA.slug,
        kind: 'alias',
      });
    }
    // A BE coop has no alias on opencoop.eu.
    for (const host of otherZone) await expect(service.resolve(host)).resolves.toBeNull();
    // B keeps its alias off.
    await expect(service.resolve(`${coopB.slug}.opencoop.be`)).resolves.toBeNull();

    await prisma.coop.update({ where: { id: coopA.id }, data: { aliasEnabled: false } });
    await service.invalidateCoop(coopA.id);
    for (const host of hosts) await expect(service.resolve(host)).resolves.toBeNull();
  });

  it('resolves an NL alias on opencoop.eu only', async () => {
    await prisma.coop.update({
      where: { id: coopA.id },
      data: { aliasEnabled: true, country: 'NL' },
    });
    for (const host of [`${coopA.slug}.opencoop.eu`, `acc-${coopA.slug}.opencoop.eu`]) {
      await expect(service.resolve(host)).resolves.toEqual({
        coopSlug: coopA.slug,
        kind: 'alias',
      });
    }
    for (const host of [`${coopA.slug}.opencoop.be`, `acc-${coopA.slug}.opencoop.be`]) {
      await expect(service.resolve(host)).resolves.toBeNull();
    }
  });

  it.each(['ESSENTIALS', 'FREE'] as const)(
    'returns null for a downgraded %s coop that kept aliasEnabled',
    async (plan) => {
      await prisma.coop.update({ where: { id: coopA.id }, data: { aliasEnabled: true, plan } });
      await expect(service.resolve(`${coopA.slug}.opencoop.be`)).resolves.toBeNull();
      await expect(service.resolve(`acc-${coopA.slug}.opencoop.be`)).resolves.toBeNull();
    },
  );

  it('resolves a retired slug to the current slug', async () => {
    const retired = `${coopA.slug}-old`;
    await prisma.coopSlug.create({
      data: { coopId: coopA.id, slug: retired, retiredAt: new Date() },
    });
    await prisma.coop.update({ where: { id: coopA.id }, data: { aliasEnabled: true } });
    await expect(service.resolve(`${retired}.opencoop.be`)).resolves.toEqual({
      coopSlug: coopA.slug,
      kind: 'alias',
    });
    await expect(service.resolve(`acc-${retired}.opencoop.be`)).resolves.toEqual({
      coopSlug: coopA.slug,
      kind: 'alias',
    });
    // The zone comes from the current coop.
    await expect(service.resolve(`acc-${retired}.opencoop.eu`)).resolves.toBeNull();
    // A downgrade stops the retired slug too.
    await prisma.coop.update({ where: { id: coopA.id }, data: { plan: 'ESSENTIALS' } });
    await service.invalidateCoop(coopA.id);
    await expect(service.resolve(`${retired}.opencoop.be`)).resolves.toBeNull();
  });

  it('returns null for an unknown slug', async () => {
    await expect(service.resolve('dbtest-no-such-coop-x.opencoop.be')).resolves.toBeNull();
  });

  it('never resolves a platform-zone host stored as a custom domain', async () => {
    const zoneHost = `${coopA.slug}-zone.opencoop.be`;
    await prisma.coop.update({ where: { id: coopA.id }, data: { customDomain: zoneHost } });
    await expect(service.resolve(zoneHost)).resolves.toBeNull();
  });
});
