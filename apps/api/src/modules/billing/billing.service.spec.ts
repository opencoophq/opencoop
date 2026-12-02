import { BadRequestException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';

function subscriptionEvent(status: string) {
  return {
    id: 'sub_1',
    status,
    cancel_at_period_end: false,
    canceled_at: null,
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

describe('BillingService Stripe subscription state', () => {
  const prisma = {
    subscription: {
      update: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };
  const stripe = {
    subscriptions: { retrieve: jest.fn() },
  };
  const service = new BillingService(prisma as any, stripe as any, new AppUrlService());

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('activates the coop subscription when checkout completes', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1' },
      subscription: 'sub_1',
    } as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { coopId: 'coop-1' },
      data: expect.objectContaining({
        stripeSubscriptionId: 'sub_1',
        status: 'ACTIVE',
        stripePriceId: 'price_1',
      }),
    });
  });

  it('marks the subscription past due and stamps the lapse once', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });

    await service.handleInvoicePaymentFailed({
      parent: { subscription_details: { subscription: 'sub_1' } },
    } as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: { status: 'PAST_DUE', lapsedAt: expect.any(Date) },
    });
  });

  it('does not restart the lapse clock when a later failure arrives', async () => {
    const lapsedAt = new Date('2026-02-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt });

    await service.handleInvoicePaymentFailed({
      parent: { subscription_details: { subscription: 'sub_1' } },
    } as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: { status: 'PAST_DUE', lapsedAt },
    });
  });

  it('does nothing when a failed invoice has no subscription', async () => {
    await service.handleInvoicePaymentFailed({ parent: null } as any);
    expect(prisma.subscription.update).not.toHaveBeenCalled();
    expect(prisma.subscription.findUnique).not.toHaveBeenCalled();
  });

  it('marks the subscription canceled when Stripe deletes it and keeps an existing lapse', async () => {
    const lapsedAt = new Date('2026-02-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt });

    await service.handleSubscriptionDeleted({ id: 'sub_1' } as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'CANCELED', lapsedAt }),
    });
  });

  it('clears the lapse clock when the subscription is active again', async () => {
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      lapsedAt: new Date('2026-02-01T00:00:00.000Z'),
    });

    await service.handleSubscriptionUpdated(subscriptionEvent('active') as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'ACTIVE', lapsedAt: null }),
    });
  });

  it.each([
    ['active', 'ACTIVE'],
    ['past_due', 'PAST_DUE'],
    ['canceled', 'CANCELED'],
    ['unpaid', 'UNPAID'],
    ['incomplete', 'INCOMPLETE'],
    ['incomplete_expired', 'INCOMPLETE'],
    ['trialing', 'TRIALING'],
    ['paused', 'PAST_DUE'],
    ['no_such_status', 'UNPAID'],
  ])('stores Stripe status %s as %s', async (stripeStatus, expected) => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1' });

    await service.handleSubscriptionUpdated(subscriptionEvent(stripeStatus) as any);

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: expected }),
    });
  });
});

describe('BillingService.createCheckoutSession VAT', () => {
  const ENV_KEYS = [
    'STRIPE_TAX_RATE_ID',
    'STRIPE_ESSENTIALS_YEARLY_PRICE_ID',
    'STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};

  const prisma = {
    coop: { findUnique: jest.fn() },
    subscription: { upsert: jest.fn() },
  };
  const stripe = {
    customers: { create: jest.fn() },
    checkout: { sessions: { create: jest.fn() } },
  };
  const service = new BillingService(prisma as any, stripe as any, new AppUrlService());

  beforeAll(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.STRIPE_TAX_RATE_ID = 'txr_test_btw21';
    process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID = 'price_ess_yearly';
    process.env.STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID = 'price_pro_monthly';
    prisma.coop.findUnique.mockResolvedValue({
      id: 'coop_1',
      name: 'Coop',
      subscription: { stripeCustomerId: 'cus_1' },
    });
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });
  });

  it('puts the configured tax rate on the line item and on the subscription', async () => {
    await expect(service.createCheckoutSession('coop_1', 'ESSENTIALS', 'YEARLY')).resolves.toEqual({
      url: 'https://checkout.test/s',
    });

    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
    const payload = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(payload.line_items).toEqual([
      { price: 'price_ess_yearly', quantity: 1, tax_rates: ['txr_test_btw21'] },
    ]);
    expect(payload.subscription_data.default_tax_rates).toEqual(['txr_test_btw21']);
    expect(payload.automatic_tax).toBeUndefined();
  });

  it('uses whichever tax rate is configured', async () => {
    process.env.STRIPE_TAX_RATE_ID = 'txr_other';

    await service.createCheckoutSession('coop_1', 'PROFESSIONAL', 'MONTHLY');

    const payload = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(payload.line_items[0]).toEqual({
      price: 'price_pro_monthly',
      quantity: 1,
      tax_rates: ['txr_other'],
    });
    expect(payload.subscription_data.default_tax_rates).toEqual(['txr_other']);
  });

  it.each([undefined, '', '   '])(
    'refuses checkout without calling Stripe when STRIPE_TAX_RATE_ID is %p',
    async (value) => {
      if (value === undefined) delete process.env.STRIPE_TAX_RATE_ID;
      else process.env.STRIPE_TAX_RATE_ID = value;
      prisma.coop.findUnique.mockResolvedValue({ id: 'coop_1', name: 'Coop', subscription: null });

      await expect(
        service.createCheckoutSession('coop_1', 'ESSENTIALS', 'YEARLY'),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(stripe.customers.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    },
  );
});

describe('BillingService Stripe return URLs', () => {
  const saved = {
    FRONTEND_URL: process.env.FRONTEND_URL,
    STRIPE_TAX_RATE_ID: process.env.STRIPE_TAX_RATE_ID,
    STRIPE_ESSENTIALS_YEARLY_PRICE_ID: process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID,
  };
  const prisma = {
    coop: { findUnique: jest.fn() },
    subscription: { upsert: jest.fn(), findUnique: jest.fn() },
  };
  const stripe = {
    checkout: { sessions: { create: jest.fn() } },
    billingPortal: { sessions: { create: jest.fn() } },
  };
  const service = new BillingService(prisma as any, stripe as any, new AppUrlService());

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://opencoop.be';
    process.env.STRIPE_TAX_RATE_ID = 'txr_test_btw21';
    process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID = 'price_ess_yearly';
    prisma.coop.findUnique.mockResolvedValue({
      id: 'coop_1',
      name: 'Coop',
      subscription: { stripeCustomerId: 'cus_1' },
    });
    prisma.subscription.findUnique.mockResolvedValue({ stripeCustomerId: 'cus_1' });
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });
    stripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://portal.test/s' });
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('sends checkout back to the billing page on FRONTEND_URL', async () => {
    await service.createCheckoutSession('coop_1', 'ESSENTIALS', 'YEARLY');

    const payload = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(payload.success_url).toBe('https://opencoop.be/dashboard/admin/billing?success=true');
    expect(payload.cancel_url).toBe('https://opencoop.be/dashboard/admin/billing?canceled=true');
  });

  it('sends the billing portal back to the billing page on FRONTEND_URL', async () => {
    await service.createPortalSession('coop_1');

    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: 'https://opencoop.be/dashboard/admin/billing',
    });
  });
});
