import { PrismaClient } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { PlatformStatsService } from './platform-stats.service';

describeDb('PlatformStatsService (database)', () => {
  let prisma: PrismaClient;
  let service: PlatformStatsService;

  beforeAll(() => {
    prisma = createTestPrisma();
    service = new PlatformStatsService(prisma as never);
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('runs every aggregate query against the real schema', async () => {
    const coop = await createTestCoop(prisma);
    await createTestShareholder(prisma, coop.id);
    const from = new Date(Date.now() - 60_000);
    const to = new Date(Date.now() + 60_000);

    const overview = await service.listCoopsOverview();
    expect(overview.find((row) => row.slug === coop.slug)).toMatchObject({
      plan: 'FREE',
      activeShareholders: 1,
      subscriptionStatus: 'NONE',
    });

    const stats = await service.getPlatformStats();
    expect(stats.totalCoops).toBeGreaterThanOrEqual(1);
    expect(stats.coopsBySubscriptionStatus.NONE).toBeGreaterThanOrEqual(1);

    const activity = await service.getRegistrationActivity(from, to);
    expect(activity.coops.find((row) => row.slug === coop.slug)).toMatchObject({
      newShareholders: 1,
      registrations: { total: 0, byType: {}, byStatus: {} },
    });

    await expect(service.getSystemStats()).resolves.toMatchObject({
      totalCoops: stats.totalCoops,
    });
  });
});
