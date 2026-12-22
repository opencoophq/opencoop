import { Logger } from '@nestjs/common';
import { BillingService } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';

jest.mock('@sentry/nestjs', () => ({ captureMessage: jest.fn(), captureException: jest.fn() }));

const SENTINEL = 'sentinel-secret-redis-host-10.0.0.7';

function invoice(subscription: string) {
  return { id: 'in_1', parent: { subscription_details: { subscription } } } as any;
}

function stripeSubscription(status = 'active') {
  return {
    id: 'sub_1',
    customer: 'cus_1',
    status,
    cancel_at_period_end: false,
    canceled_at: null,
    latest_invoice: 'in_other',
    items: {
      data: [
        {
          price: { id: 'price_1' },
          current_period_start: 1_700_000_000,
          current_period_end: 1_700_086_400,
        },
      ],
    },
  };
}

/**
 * Billing webhooks change the Pro entitlement that the host resolver caches
 * (#347). Each handler that writes drops the coop's cached hosts after the
 * write, and a cache failure never fails the webhook.
 */
describe('BillingService host cache invalidation', () => {
  const prisma = {
    subscription: { update: jest.fn(), upsert: jest.fn(), findUnique: jest.fn() },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = {
    subscriptions: { retrieve: jest.fn() },
    invoices: { retrieve: jest.fn() },
  };
  const hostResolver = { invalidateCoop: jest.fn() };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    { check: jest.fn() } as any,
    {} as any,
    { log: jest.fn() } as any,
    hostResolver as any,
  );
  let warn: jest.SpyInstance;

  const existingRow = { id: 'row-1', coopId: 'coop-1', lapsedAt: null };

  const handlers: Array<[string, jest.Mock, () => Promise<unknown>]> = [
    [
      'handleCheckoutCompleted',
      prisma.$transaction,
      () =>
        service.handleCheckoutCompleted({
          metadata: { coopId: 'coop-1', plan: 'PROFESSIONAL', billingPeriod: 'YEARLY' },
          subscription: 'sub_1',
          customer: 'cus_1',
        } as any),
    ],
    [
      'handleInvoicePaid',
      prisma.subscription.update,
      () => service.handleInvoicePaid(invoice('sub_1')),
    ],
    [
      'handleInvoicePaymentFailed',
      prisma.subscription.update,
      () => service.handleInvoicePaymentFailed(invoice('sub_1')),
    ],
    [
      'handleSubscriptionUpdated',
      prisma.$transaction,
      () => service.handleSubscriptionUpdated({ id: 'sub_1' } as any),
    ],
    [
      'handleSubscriptionDeleted',
      prisma.subscription.update,
      () => service.handleSubscriptionDeleted({ id: 'sub_1' } as any),
    ],
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    hostResolver.invalidateCoop.mockResolvedValue(undefined);
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    // checkout looks the row up by coopId (none yet); the others by stripeSubscriptionId.
    prisma.subscription.findUnique.mockImplementation(async ({ where }: any) =>
      where.coopId ? null : existingRow,
    );
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSubscription());
  });

  afterEach(() => warn.mockRestore());

  it.each(handlers)(
    '%s drops the coop host cache once, after the write',
    async (_name, write, run) => {
      await run();

      expect(write).toHaveBeenCalledTimes(1);
      expect(hostResolver.invalidateCoop).toHaveBeenCalledTimes(1);
      expect(hostResolver.invalidateCoop).toHaveBeenCalledWith('coop-1');
      expect(write.mock.invocationCallOrder[0]).toBeLessThan(
        hostResolver.invalidateCoop.mock.invocationCallOrder[0],
      );
    },
  );

  it.each(handlers)(
    '%s keeps the write and resolves when the cache drop fails, logging no error text',
    async (_name, write, run) => {
      hostResolver.invalidateCoop.mockRejectedValue(new Error(SENTINEL));

      await expect(run()).resolves.toBeUndefined();

      expect(write).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = String(warn.mock.calls[0][0]);
      expect(logged).toContain('coop-1');
      expect(logged).toContain('Error');
      expect(logged).not.toContain(SENTINEL);
    },
  );

  it('logs only the type when the cache drop rejects with a non-Error', async () => {
    hostResolver.invalidateCoop.mockRejectedValue(SENTINEL);

    await service.handleSubscriptionDeleted({ id: 'sub_1' } as any);

    const logged = String(warn.mock.calls[0][0]);
    expect(logged).toContain('string');
    expect(logged).not.toContain(SENTINEL);
  });

  it.each([
    ['handleInvoicePaid', () => service.handleInvoicePaid(invoice('sub_x'))],
    ['handleInvoicePaymentFailed', () => service.handleInvoicePaymentFailed(invoice('sub_x'))],
    ['handleSubscriptionUpdated', () => service.handleSubscriptionUpdated({ id: 'sub_x' } as any)],
    ['handleSubscriptionDeleted', () => service.handleSubscriptionDeleted({ id: 'sub_x' } as any)],
  ])('%s does not drop the cache for an unknown subscription', async (_name, run) => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    await run();

    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
  });

  it('checkout without a coopId does not drop the cache', async () => {
    await service.handleCheckoutCompleted({ metadata: {}, subscription: 'sub_1' } as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
  });

  it('checkout for a deleted coop does not drop the cache', async () => {
    prisma.coop.findUnique.mockResolvedValue(null);

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1' },
      subscription: 'sub_1',
    } as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
  });

  it('a duplicate subscription in checkout does not drop the cache', async () => {
    prisma.subscription.findUnique.mockResolvedValue({
      ...existingRow,
      stripeSubscriptionId: 'sub_live',
      status: 'ACTIVE',
    });

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1' },
      subscription: 'sub_1',
    } as any);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
  });
});
