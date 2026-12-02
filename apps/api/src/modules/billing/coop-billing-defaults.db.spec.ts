import { randomUUID } from 'crypto';
import { PrismaClient } from '@opencoop/database';
import { createTestPrisma, describeDb } from '../../test-utils/test-db';
import { computeIsReadOnly } from '../auth/compute-readonly';
import { isExemptFromPlanLimits } from './plan-entitlements';

/** The read-only rule before EE-75 added billingMode, kept here as the reference. */
function preChangeIsReadOnly(coop: {
  plan: string;
  trialEndsAt: Date | null;
  subscription: { status: string } | null;
}): boolean {
  if (coop.plan === 'FREE') return false;
  if (coop.subscription?.status === 'ACTIVE') return false;
  if (coop.trialEndsAt && coop.trialEndsAt > new Date()) return false;
  return true;
}

/**
 * Rows written the way a pre-EE-75 coop exists in the database: raw SQL that
 * does not name billingMode or planLimitsEnforced. The migration defaults must
 * leave plan, trial and read-only state exactly as they were.
 */
describeDb('coop billing defaults for existing rows (database)', () => {
  let prisma: PrismaClient;
  const ids: string[] = [];
  const DAY = 24 * 60 * 60 * 1000;
  const future = new Date(Date.now() + 10 * DAY);
  const past = new Date(Date.now() - 10 * DAY);
  const run = randomUUID().slice(0, 8);

  const cases = [
    {
      label: 'FREE',
      slug: `dbtest-ee75-free-${run}`,
      plan: 'FREE',
      trialEndsAt: null,
      readOnly: false,
    },
    { label: 'demo', slug: 'demo', plan: 'FREE', trialEndsAt: null, readOnly: false },
    {
      label: 'PROFESSIONAL, no trial',
      slug: `dbtest-ee75-pro-${run}`,
      plan: 'PROFESSIONAL',
      trialEndsAt: null,
      readOnly: true,
    },
    {
      label: 'ESSENTIALS, trial running',
      slug: `dbtest-ee75-ess-future-${run}`,
      plan: 'ESSENTIALS',
      trialEndsAt: future,
      readOnly: false,
    },
    {
      label: 'ESSENTIALS, trial over',
      slug: `dbtest-ee75-ess-past-${run}`,
      plan: 'ESSENTIALS',
      trialEndsAt: past,
      readOnly: true,
    },
  ] as const;
  let demoPreexisting = false;

  beforeAll(async () => {
    prisma = createTestPrisma();
    demoPreexisting = !!(await prisma.coop.findUnique({ where: { slug: 'demo' } }));
    for (const [i, c] of cases.entries()) {
      if (c.slug === 'demo' && demoPreexisting) continue;
      const id = `ee75-${run}-${i}`;
      ids.push(id);
      await prisma.$executeRaw`
        INSERT INTO "coops" ("id", "slug", "name", "ogmPrefix", "plan", "trialEndsAt", "updatedAt")
        VALUES (${id}, ${c.slug}, ${c.label}, ${`e${run}${i}`}, ${c.plan}::"CoopPlan", (${c.trialEndsAt?.toISOString() ?? null}::timestamptz AT TIME ZONE 'UTC'), now())
      `;
    }
  });

  afterAll(async () => {
    await prisma.coop.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it.each(cases.map((c) => [c.label, c] as const))(
    '%s: STRIPE, limits not enforced, plan/trial unchanged, read-only as before',
    async (_label, c) => {
      const row = await prisma.coop.findUniqueOrThrow({
        where: { slug: c.slug },
        include: { subscription: true },
      });
      if (c.slug === 'demo' && demoPreexisting) {
        // A seeded demo row is not ours to assert on beyond the defaults rule.
        expect(isExemptFromPlanLimits(row)).toBe(true);
        return;
      }

      expect(row.billingMode).toBe('STRIPE');
      expect(row.planLimitsEnforced).toBe(false);
      expect(row.plan).toBe(c.plan);
      expect(row.trialEndsAt).toEqual(c.trialEndsAt);
      expect(row.subscription).toBeNull();

      expect(computeIsReadOnly(row)).toBe(c.readOnly);
      expect(computeIsReadOnly(row)).toBe(preChangeIsReadOnly(row));
      expect(isExemptFromPlanLimits(row)).toBe(true);
    },
  );
});
