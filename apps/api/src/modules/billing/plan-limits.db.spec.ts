import { PrismaClient } from '@opencoop/database';
import { PlanLimitsService } from './plan-limits.service';
import { PlanLimitException } from './plan-entitlements';
import { ShareClassesService } from '../shares/share-classes.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';

describeDb('share class plan limit (database)', () => {
  let prisma: PrismaClient;
  let service: ShareClassesService;
  const audit = { log: jest.fn(), diff: jest.fn().mockReturnValue([]) };

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    service = new ShareClassesService(
      prisma as never,
      audit as never,
      new PlanLimitsService(prisma as never),
    );
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  async function coop(data: {
    plan: 'FREE' | 'ESSENTIALS' | 'PROFESSIONAL';
    planLimitsEnforced?: boolean;
    slug?: string;
  }) {
    const created = await createTestCoop(prisma);
    return prisma.coop.update({
      where: { id: created.id },
      data: { planLimitsEnforced: true, billingMode: 'STRIPE', ...data },
    });
  }

  const shareClass = (code: string) => ({ name: `Klasse ${code}`, code, pricePerShare: 50 });
  const count = (coopId: string) => prisma.shareClass.count({ where: { coopId } });

  it('lets an enforced Essentials coop add 1 class and refuses the 2nd', async () => {
    const c = await coop({ plan: 'ESSENTIALS' });

    await service.create(c.id, shareClass('A') as never);
    await expect(service.create(c.id, shareClass('B') as never)).rejects.toBeInstanceOf(
      PlanLimitException,
    );
    await expect(
      service.importCsv(c.id, 'name;code;price\nKlasse C;C;50\n'),
    ).rejects.toBeInstanceOf(PlanLimitException);

    expect(await count(c.id)).toBe(1);
  });

  it('keeps and allows editing classes of a coop downgraded to Essentials, refuses a 3rd', async () => {
    const c = await coop({ plan: 'PROFESSIONAL' });
    const a = await service.create(c.id, shareClass('A') as never);
    await service.create(c.id, shareClass('B') as never);

    await prisma.coop.update({ where: { id: c.id }, data: { plan: 'ESSENTIALS' } });

    expect(await count(c.id)).toBe(2);
    await expect(
      service.update(a.id, c.id, { name: 'Klasse A hernoemd' } as never),
    ).resolves.toMatchObject({ name: 'Klasse A hernoemd' });
    // Re-importing the existing codes creates nothing and is allowed.
    await expect(
      service.importCsv(c.id, 'name;code;price\nKlasse A;A;50\nKlasse B;B;50\n'),
    ).resolves.toEqual({ imported: 0, skipped: 2 });
    await expect(service.create(c.id, shareClass('C') as never)).rejects.toBeInstanceOf(
      PlanLimitException,
    );

    expect(await count(c.id)).toBe(2);
  });

  it('lets Professional add many classes', async () => {
    const c = await coop({ plan: 'PROFESSIONAL' });
    await service.create(c.id, shareClass('A') as never);
    await service.importCsv(c.id, 'name;code;price\nKlasse B;B;50\nKlasse C;C;50\nKlasse D;D;50\n');
    expect(await count(c.id)).toBe(4);
  });

  it('lets a legacy FREE coop add many classes', async () => {
    const c = await coop({ plan: 'FREE', planLimitsEnforced: false });
    for (const code of ['A', 'B', 'C']) await service.create(c.id, shareClass(code) as never);
    expect(await count(c.id)).toBe(3);
  });

  it('lets the demo coop add many classes even on enforced Essentials', async () => {
    // The test database must not hold a real demo coop: this test borrows the slug.
    expect(await prisma.coop.findUnique({ where: { slug: 'demo' } })).toBeNull();
    const c = await coop({ plan: 'ESSENTIALS' });
    // Move it to the demo slug for this test, then back, so cleanup finds it.
    await prisma.coop.update({ where: { id: c.id }, data: { slug: 'demo' } });
    try {
      for (const code of ['A', 'B', 'C']) await service.create(c.id, shareClass(code) as never);
      expect(await count(c.id)).toBe(3);
    } finally {
      await prisma.coop.update({ where: { id: c.id }, data: { slug: c.slug } });
    }
  });
});
