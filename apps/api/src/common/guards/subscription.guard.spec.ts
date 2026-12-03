import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionGuard } from './subscription.guard';
import { BillingService } from '../../modules/billing/billing.service';
import { AppUrlService } from '../urls/app-url.service';

function ctx(method: string, coopId = 'coop-1', role = 'COOP_ADMIN'): ExecutionContext {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({
      getRequest: () => ({ method, params: { coopId }, user: { role } }),
    }),
  } as unknown as ExecutionContext;
}

describe('SubscriptionGuard with the real read-only rule', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const expiredTrial = new Date(now.getTime() - 60_000);
  const prisma = { coop: { findUnique: jest.fn() } };
  const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;
  // Real BillingService: the guard result follows computeIsReadOnly on the stored row.
  const guard = new SubscriptionGuard(
    reflector,
    new BillingService(
      prisma as never,
      null,
      new AppUrlService(),
      { check: jest.fn() } as never,
      {} as never,
      { log: jest.fn() } as never,
      { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as never,
    ),
  );

  function coopRow(over: Record<string, unknown>) {
    return {
      id: 'coop-1',
      slug: 'trial-coop',
      plan: 'ESSENTIALS',
      billingMode: 'STRIPE',
      trialEndsAt: expiredTrial,
      subscription: null,
      ...over,
    };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now });
    prisma.coop.findUnique.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('expired trial, no subscription', () => {
    beforeEach(() => prisma.coop.findUnique.mockResolvedValue(coopRow({})));

    it('lets GET through', async () => {
      await expect(guard.canActivate(ctx('GET'))).resolves.toBe(true);
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
      'refuses %s with 403 SUBSCRIPTION_REQUIRED',
      async (method) => {
        const err = await guard.canActivate(ctx(method)).catch((e) => e);
        expect(err.getStatus()).toBe(403);
        expect(err.getResponse()).toMatchObject({ code: 'SUBSCRIPTION_REQUIRED' });
      },
    );

    it('lets a system admin write', async () => {
      await expect(guard.canActivate(ctx('POST', 'coop-1', 'SYSTEM_ADMIN'))).resolves.toBe(true);
    });
  });

  it.each([
    ['FREE', { plan: 'FREE', trialEndsAt: null }],
    ['INVOICE', { plan: 'PROFESSIONAL', billingMode: 'INVOICE', trialEndsAt: null }],
    ['an ACTIVE subscription', { subscription: { status: 'ACTIVE' } }],
  ])('lets writes through for %s', async (_label, over) => {
    prisma.coop.findUnique.mockResolvedValue(coopRow(over));
    for (const method of ['POST', 'PUT', 'DELETE']) {
      await expect(guard.canActivate(ctx(method))).resolves.toBe(true);
    }
  });
});
