import { NotFoundException } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';
import { PlanLimitException } from './plan-entitlements';

const ESSENTIALS = {
  plan: 'ESSENTIALS',
  slug: 'nieuwe-coop',
  billingMode: 'STRIPE',
  planLimitsEnforced: true,
};

function setup(coop: Record<string, unknown> | null, shareClassCount = 0) {
  const prisma = {
    coop: { findUnique: jest.fn().mockResolvedValue(coop) },
    shareClass: { count: jest.fn().mockResolvedValue(shareClassCount) },
  };
  return { service: new PlanLimitsService(prisma as never), prisma };
}

async function planLimitError(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  const error = await promise.then(
    () => {
      throw new Error('Expected PlanLimitException');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PlanLimitException);
  return (error as PlanLimitException).getResponse() as Record<string, unknown>;
}

describe('PlanLimitsService', () => {
  describe('assertFeature', () => {
    it.each(['bankImport', 'branding'] as const)(
      'refuses %s on an enforced Essentials coop',
      async (feature) => {
        const { service } = setup(ESSENTIALS);
        expect(await planLimitError(service.assertFeature('c1', feature))).toMatchObject({
          code: 'PLAN_LIMIT',
          feature,
        });
      },
    );

    it.each([
      ['PROFESSIONAL', { ...ESSENTIALS, plan: 'PROFESSIONAL' }],
      ['FREE', { ...ESSENTIALS, plan: 'FREE' }],
      ['demo', { ...ESSENTIALS, slug: 'demo' }],
      ['INVOICE', { ...ESSENTIALS, billingMode: 'INVOICE' }],
      ['not enforced', { ...ESSENTIALS, planLimitsEnforced: false }],
    ])('allows bank import and branding for %s', async (_label, coop) => {
      const { service } = setup(coop);
      await expect(service.assertFeature('c1', 'bankImport')).resolves.toBeUndefined();
      await expect(service.assertFeature('c1', 'branding')).resolves.toBeUndefined();
    });

    it('throws NotFound for an unknown coop', async () => {
      const { service } = setup(null);
      await expect(service.assertFeature('nope', 'branding')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('assertCanAddShareClasses', () => {
    it('lets an enforced Essentials coop add its first class', async () => {
      const { service, prisma } = setup(ESSENTIALS, 0);
      await expect(service.assertCanAddShareClasses('c1', 1)).resolves.toBeUndefined();
      expect(prisma.shareClass.count).toHaveBeenCalledWith({ where: { coopId: 'c1' } });
    });

    it('refuses the second class with limit 1', async () => {
      const { service } = setup(ESSENTIALS, 1);
      expect(await planLimitError(service.assertCanAddShareClasses('c1', 1))).toMatchObject({
        code: 'PLAN_LIMIT',
        feature: 'shareClasses',
        limit: 1,
      });
    });

    it('refuses a batch that would pass the limit', async () => {
      const { service } = setup(ESSENTIALS, 0);
      await expect(service.assertCanAddShareClasses('c1', 2)).rejects.toBeInstanceOf(
        PlanLimitException,
      );
    });

    it('refuses new classes for a coop already over the limit (grandfathered after downgrade)', async () => {
      const { service } = setup(ESSENTIALS, 3);
      await expect(service.assertCanAddShareClasses('c1', 1)).rejects.toBeInstanceOf(
        PlanLimitException,
      );
    });

    it.each([
      ['PROFESSIONAL', { ...ESSENTIALS, plan: 'PROFESSIONAL' }],
      ['FREE', { ...ESSENTIALS, plan: 'FREE' }],
      ['demo', { ...ESSENTIALS, slug: 'demo' }],
    ])('does not count classes for %s', async (_label, coop) => {
      const { service, prisma } = setup(coop, 50);
      await expect(service.assertCanAddShareClasses('c1', 10)).resolves.toBeUndefined();
      expect(prisma.shareClass.count).not.toHaveBeenCalled();
    });
  });
});
