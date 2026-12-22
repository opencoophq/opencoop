import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { computeIsReadOnly } from '../auth/compute-readonly';
import { DEMO_COOP_SLUG, isExemptFromPlanLimits } from './plan-entitlements';
import { publicSignupClosed } from './signup-grace';

jest.mock('@sentry/nestjs', () => ({ captureMessage: jest.fn(), captureException: jest.fn() }));

function subscriptionEvent(status: string) {
  return {
    id: 'sub_1',
    customer: 'cus_1',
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
      upsert: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = {
    subscriptions: { retrieve: jest.fn() },
    invoices: { retrieve: jest.fn() },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  /** A subscription.updated event whose fresh Stripe read matches the payload. */
  function updated(sub: unknown) {
    stripe.subscriptions.retrieve.mockResolvedValue(sub);
    return service.handleSubscriptionUpdated(sub as any);
  }
  const PRICE_ENV = [
    'STRIPE_ESSENTIALS_MONTHLY_PRICE_ID',
    'STRIPE_ESSENTIALS_YEARLY_PRICE_ID',
    'STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID',
    'STRIPE_PROFESSIONAL_YEARLY_PRICE_ID',
  ] as const;
  const savedPriceEnv: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of PRICE_ENV) savedPriceEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of PRICE_ENV) {
      if (savedPriceEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedPriceEnv[key];
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    process.env.STRIPE_ESSENTIALS_MONTHLY_PRICE_ID = 'price_ess_monthly';
    process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID = 'price_ess_yearly';
    process.env.STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID = 'price_pro_monthly';
    process.env.STRIPE_PROFESSIONAL_YEARLY_PRICE_ID = 'price_pro_yearly';
  });

  function subscriptionWithPrice(priceId: string) {
    const event = subscriptionEvent('active');
    event.items.data[0].price.id = priceId;
    return event;
  }

  it('sets the coop plan from checkout metadata so a trial coop that buys Professional is not limited', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1', plan: 'PROFESSIONAL', billingPeriod: 'YEARLY' },
      subscription: 'sub_1',
    } as any);

    expect(prisma.coop.update).toHaveBeenCalledWith({
      where: { id: 'coop-1' },
      data: { plan: 'PROFESSIONAL' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ plan: 'FREE', billingMode: 'STRIPE' }],
    [{ plan: 'PROFESSIONAL', billingMode: 'INVOICE' }],
  ])(
    'never moves a FREE or invoiced coop to a paid plan from a completed checkout (%p)',
    async (coop) => {
      prisma.coop.findUnique.mockResolvedValue(coop);
      stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

      await service.handleCheckoutCompleted({
        metadata: { coopId: 'coop-1', plan: 'PROFESSIONAL', billingPeriod: 'YEARLY' },
        subscription: 'sub_1',
      } as any);

      expect(prisma.subscription.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'FREE', 'ENTERPRISE'])(
    'leaves the coop plan alone when checkout metadata plan is %p',
    async (plan) => {
      stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

      await service.handleCheckoutCompleted({
        metadata: { coopId: 'coop-1', ...(plan ? { plan } : {}) },
        subscription: 'sub_1',
      } as any);

      expect(prisma.subscription.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['price_ess_monthly', 'ESSENTIALS'],
    ['price_ess_yearly', 'ESSENTIALS'],
    ['price_pro_monthly', 'PROFESSIONAL'],
    ['price_pro_yearly', 'PROFESSIONAL'],
  ])('maps subscription price %s onto plan %s (portal up/downgrade)', async (priceId, plan) => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', coopId: 'coop-1' });

    await updated(subscriptionWithPrice(priceId));

    expect(prisma.coop.update).toHaveBeenCalledWith({ where: { id: 'coop-1' }, data: { plan } });
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ stripePriceId: priceId }),
    });
  });

  it.each([
    [{ plan: 'FREE', billingMode: 'STRIPE' }],
    [{ plan: 'PROFESSIONAL', billingMode: 'INVOICE' }],
  ])(
    'never changes the plan of a FREE or invoiced coop from a renewal webhook (%p)',
    async (coop) => {
      prisma.coop.findUnique.mockResolvedValue(coop);
      prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', coopId: 'coop-1' });

      await updated(subscriptionWithPrice('price_pro_yearly'));

      expect(prisma.coop.update).not.toHaveBeenCalled();
      expect(prisma.subscription.update).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves the coop plan alone for an unknown price ID', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', coopId: 'coop-1' });

    await updated(subscriptionWithPrice('price_legacy'));

    expect(prisma.coop.update).not.toHaveBeenCalled();
    expect(prisma.subscription.update).toHaveBeenCalledTimes(1);
  });

  it('does not match an unset price env var against a missing price', async () => {
    delete process.env.STRIPE_ESSENTIALS_MONTHLY_PRICE_ID;
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', coopId: 'coop-1' });
    const event = subscriptionEvent('active') as any;
    event.items.data = [];

    await updated(event);

    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('clears the cancel flags of an earlier subscription on a re-subscribe', async () => {
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      stripeSubscriptionId: 'sub_old',
      status: 'CANCELED',
      lapsedAt: new Date('2026-02-01T00:00:00.000Z'),
      cancelAtPeriodEnd: true,
      canceledAt: new Date('2026-02-01T00:00:00.000Z'),
    });
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1' },
      subscription: 'sub_1',
      customer: 'cus_1',
    } as any);

    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          stripeSubscriptionId: 'sub_1',
          status: 'ACTIVE',
          cancelAtPeriodEnd: false,
          canceledAt: null,
        }),
      }),
    );
  });

  it('activates the coop subscription when checkout completes', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

    await service.handleCheckoutCompleted({
      metadata: { coopId: 'coop-1' },
      subscription: 'sub_1',
    } as any);

    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { coopId: 'coop-1' },
        update: expect.objectContaining({
          stripeSubscriptionId: 'sub_1',
          status: 'ACTIVE',
          lapsedAt: null,
          stripePriceId: 'price_1',
        }),
      }),
    );
  });

  const invoiceFor = (sub = 'sub_1') =>
    ({ parent: { subscription_details: { subscription: sub } } }) as any;

  it('marks the subscription past due and stamps the lapse once', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('past_due'));

    await service.handleInvoicePaymentFailed(invoiceFor());

    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'PAST_DUE', lapsedAt: expect.any(Date) }),
    });
  });

  it('does not restart the lapse clock when a later failure arrives', async () => {
    const lapsedAt = new Date('2026-02-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt });
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('past_due'));

    await service.handleInvoicePaymentFailed(invoiceFor());

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'PAST_DUE', lapsedAt }),
    });
  });

  /** A failed invoice event for `in_1` on `sub_1`, with the Stripe state read fresh. */
  const failedInvoice = (id = 'in_1') => ({ ...invoiceFor(), id }) as any;
  const activeWithLatest = (latest: unknown) => ({
    ...subscriptionEvent('active'),
    latest_invoice: latest,
  });

  async function expectLagPastDue(invoiceStatus: string) {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
    stripe.subscriptions.retrieve.mockResolvedValue(activeWithLatest('in_1'));
    stripe.invoices.retrieve.mockResolvedValue({ id: 'in_1', status: invoiceStatus });

    await service.handleInvoicePaymentFailed(failedInvoice());

    expect(stripe.invoices.retrieve).toHaveBeenCalledWith('in_1');
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'PAST_DUE', lapsedAt: expect.any(Date) }),
    });
  }

  it('stores PAST_DUE for a failed invoice while Stripe still calls the subscription active', () =>
    expectLagPastDue('open'));

  it('stores PAST_DUE for an uncollectible latest invoice while Stripe still calls the subscription active', () =>
    expectLagPastDue('uncollectible'));

  it('accepts an expanded latest_invoice object', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
    stripe.subscriptions.retrieve.mockResolvedValue(
      activeWithLatest({ id: 'in_1', status: 'open' }),
    );
    stripe.invoices.retrieve.mockResolvedValue({ id: 'in_1', status: 'open' });

    await service.handleInvoicePaymentFailed(failedInvoice());

    expect(prisma.subscription.update.mock.calls[0][0].data.status).toBe('PAST_DUE');
  });

  it.each(['paid', 'void'])(
    'a late payment_failed after recovery keeps the row ACTIVE (invoice now %s)',
    async (invoiceStatus) => {
      // The row recovered: invoice.paid stored ACTIVE and cleared the lapse.
      prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
      stripe.subscriptions.retrieve.mockResolvedValue(activeWithLatest('in_1'));
      stripe.invoices.retrieve.mockResolvedValue({ id: 'in_1', status: invoiceStatus });

      // The event payload is the stale snapshot from when the payment failed.
      await service.handleInvoicePaymentFailed({ ...failedInvoice(), status: 'open' });

      expect(stripe.invoices.retrieve).toHaveBeenCalledWith('in_1');
      expect(prisma.subscription.update).toHaveBeenCalledWith({
        where: { id: 'row-1' },
        data: expect.objectContaining({ status: 'ACTIVE', lapsedAt: null }),
      });
    },
  );

  it('a late payment_failed for an older invoice keeps the row ACTIVE', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
    stripe.subscriptions.retrieve.mockResolvedValue(activeWithLatest('in_new'));
    stripe.invoices.retrieve.mockResolvedValue({ id: 'in_old', status: 'uncollectible' });

    await service.handleInvoicePaymentFailed(failedInvoice('in_old'));

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'ACTIVE', lapsedAt: null }),
    });
  });

  it('rethrows when the fresh invoice cannot be read, and writes nothing', async () => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt: null });
    stripe.subscriptions.retrieve.mockResolvedValue(activeWithLatest('in_1'));
    stripe.invoices.retrieve.mockRejectedValue(new Error('stripe down'));

    // Stripe retries the webhook; a guess either way could be wrong.
    await expect(service.handleInvoicePaymentFailed(failedInvoice())).rejects.toThrow(
      'stripe down',
    );
    expect(prisma.subscription.update).not.toHaveBeenCalled();
  });

  it('a late payment_failed on a canceled Stripe subscription keeps the row CANCELED', async () => {
    const lapsedAt = new Date('2026-02-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt });
    stripe.subscriptions.retrieve.mockResolvedValue({
      ...subscriptionEvent('canceled'),
      canceled_at: 1_700_050_000,
    });

    await service.handleInvoicePaymentFailed(invoiceFor());

    const data = prisma.subscription.update.mock.calls[0][0].data;
    expect(data.status).toBe('CANCELED');
    expect(data.lapsedAt).toBe(lapsedAt);
    expect(data.canceledAt).toEqual(new Date(1_700_050_000 * 1000));
  });

  it('marks a paid invoice ACTIVE and clears the lapse when Stripe says active', async () => {
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      lapsedAt: new Date('2026-02-01T00:00:00.000Z'),
    });
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));

    await service.handleInvoicePaid(invoiceFor());

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: 'ACTIVE', lapsedAt: null }),
    });
  });

  it('a late invoice.paid on a canceled Stripe subscription does not make the row ACTIVE', async () => {
    const lapsedAt = new Date('2026-02-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1', lapsedAt });
    stripe.subscriptions.retrieve.mockResolvedValue({
      ...subscriptionEvent('canceled'),
      canceled_at: 1_700_050_000,
    });

    await service.handleInvoicePaid(invoiceFor());

    const data = prisma.subscription.update.mock.calls[0][0].data;
    expect(data.status).toBe('CANCELED');
    expect(data.lapsedAt).toBe(lapsedAt);
    expect(
      computeIsReadOnly({
        plan: 'ESSENTIALS',
        billingMode: 'STRIPE',
        trialEndsAt: null,
        subscription: { status: data.status, lapsedAt: data.lapsedAt },
      }),
    ).toBe(true);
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

    await updated(subscriptionEvent('active'));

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
    ['incomplete_expired', 'CANCELED'],
    ['trialing', 'ACTIVE'],
    ['paused', 'PAST_DUE'],
    ['no_such_status', 'UNPAID'],
  ])('stores Stripe status %s as %s', async (stripeStatus, expected) => {
    prisma.subscription.findUnique.mockResolvedValue({ id: 'row-1' });

    await updated(subscriptionEvent(stripeStatus));

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({ status: expected }),
    });
  });
});

describe('BillingService Stripe trial after paying during the OpenCoop trial (#352)', () => {
  const prisma = {
    subscription: { update: jest.fn(), findUnique: jest.fn() },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = { subscriptions: { retrieve: jest.fn() } };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  afterEach(() => jest.useRealTimers());

  it('keeps the coop writable after trialEndsAt when Stripe reports trialing', async () => {
    const trialEndsAt = new Date('2026-12-31T09:00:00.000Z');
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      coopId: 'coop-1',
      lapsedAt: null,
    });

    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('trialing'));
    await service.handleSubscriptionUpdated(subscriptionEvent('trialing') as any);

    const data = prisma.subscription.update.mock.calls[0][0].data;
    expect(data).toEqual(expect.objectContaining({ status: 'ACTIVE', lapsedAt: null }));

    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() + 60 * 60 * 1000) });
    expect(
      computeIsReadOnly({
        plan: 'ESSENTIALS',
        billingMode: 'STRIPE',
        trialEndsAt,
        subscription: { status: data.status, lapsedAt: data.lapsedAt },
      }),
    ).toBe(false);
  });
});

describe('BillingService.createCheckoutSession trial_end and second subscription', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date('2026-12-02T09:00:00.000Z');
  const ENV_KEYS = ['STRIPE_TAX_RATE_ID', 'STRIPE_ESSENTIALS_MONTHLY_PRICE_ID'] as const;
  const savedEnv: Record<string, string | undefined> = {};
  const prisma = {
    coop: { findUnique: jest.fn() },
    subscription: { upsert: jest.fn() },
  };
  const stripe = {
    customers: {
      create: jest.fn(),
      update: jest.fn(),
      listTaxIds: jest.fn(),
      createTaxId: jest.fn(),
      deleteTaxId: jest.fn(),
    },
    subscriptions: { list: jest.fn() },
    checkout: { sessions: { create: jest.fn(), list: jest.fn(), expire: jest.fn() } },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );
  const coopWith = (extra: Record<string, unknown>) => ({
    id: 'coop_1',
    name: 'Coop',
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { stripeCustomerId: 'cus_1', stripeSubscriptionId: null, status: 'TRIALING' },
    ...extra,
  });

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
    jest.useFakeTimers({ now });
    process.env.STRIPE_TAX_RATE_ID = 'txr_test_btw21';
    process.env.STRIPE_ESSENTIALS_MONTHLY_PRICE_ID = 'price_ess_monthly';
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });
    stripe.customers.listTaxIds.mockResolvedValue({ data: [] });
    stripe.subscriptions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
  });

  afterEach(() => jest.useRealTimers());

  it('passes the OpenCoop trial end to Stripe when more than 48 hours remain', async () => {
    const trialEndsAt = new Date(now.getTime() + 20 * DAY);
    prisma.coop.findUnique.mockResolvedValue(coopWith({ trialEndsAt }));

    await service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');

    expect(stripe.checkout.sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_1',
        mode: 'subscription',
        line_items: [{ price: 'price_ess_monthly', quantity: 1, tax_rates: ['txr_test_btw21'] }],
        subscription_data: {
          metadata: {
            coopId: 'coop_1',
            plan: 'ESSENTIALS',
            billingPeriod: 'MONTHLY',
            taxCountry: 'BE',
            vatTreatment: 'DOMESTIC',
          },
          default_tax_rates: ['txr_test_btw21'],
          trial_end: Math.floor(trialEndsAt.getTime() / 1000),
        },
      }),
    );
  });

  it.each([
    ['48 hours left', new Date(now.getTime() + 2 * DAY)],
    ['trial over', new Date(now.getTime() - DAY)],
    ['no trial date', null],
  ])('charges at checkout without trial_end (%s)', async (_label, trialEndsAt) => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({ trialEndsAt }));

    await service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');

    const payload = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(payload.subscription_data).toEqual({
      metadata: {
        coopId: 'coop_1',
        plan: 'ESSENTIALS',
        billingPeriod: 'MONTHLY',
        taxCountry: 'BE',
        vatTreatment: 'DOMESTIC',
      },
      default_tax_rates: ['txr_test_btw21'],
    });
    expect('trial_end' in payload.subscription_data).toBe(false);
  });

  it.each(['ACTIVE', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'])(
    'refuses a second checkout with 409 for a %s subscription, before any Stripe call',
    async (status) => {
      prisma.coop.findUnique.mockResolvedValue(
        coopWith({
          subscription: { stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', status },
        }),
      );

      const result = service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');
      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toThrow('billing portal');
      expect(stripe.customers.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'TRIALING placeholder',
      { stripeCustomerId: 'cus_1', stripeSubscriptionId: null, status: 'TRIALING' },
    ],
    [
      'CANCELED subscription',
      { stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_old', status: 'CANCELED' },
    ],
    ['no subscription row', null],
  ])('allows checkout for a %s', async (_label, subscription) => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({ subscription }));
    stripe.customers.create.mockResolvedValue({ id: 'cus_new' });

    await expect(service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY')).resolves.toEqual(
      { url: 'https://checkout.test/s' },
    );
    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
  });

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'])(
    'refuses with 409 when Stripe already lists a %s subscription our row does not know yet',
    async (status) => {
      prisma.coop.findUnique.mockResolvedValue(coopWith({}));
      stripe.subscriptions.list.mockResolvedValue({
        data: [
          { id: 'sub_old', status: 'canceled' },
          { id: 'sub_live', status },
        ],
      });

      const result = service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');
      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toThrow('billing portal');
      expect(stripe.subscriptions.list).toHaveBeenCalledWith({
        customer: 'cus_1',
        status: 'all',
        limit: 10,
      });
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    },
  );

  it('allows checkout when every Stripe subscription has ended', async () => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({}));
    stripe.subscriptions.list.mockResolvedValue({
      data: [
        { id: 'sub_a', status: 'canceled' },
        { id: 'sub_b', status: 'incomplete_expired' },
      ],
    });

    await expect(service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY')).resolves.toEqual(
      { url: 'https://checkout.test/s' },
    );
  });

  it('expires every open checkout before creating a new one, so only one can be paid', async () => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({}));
    stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: 'cs_1' }, { id: 'cs_2' }] });

    await service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');

    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({
      customer: 'cus_1',
      status: 'open',
      limit: 10,
    });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_2');
    expect(stripe.checkout.sessions.expire.mock.invocationCallOrder[1]).toBeLessThan(
      stripe.checkout.sessions.create.mock.invocationCallOrder[0],
    );
  });

  it('refuses with 409 when an open checkout cannot be expired (it may just have been paid)', async () => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({}));
    stripe.checkout.sessions.list.mockResolvedValue({ data: [{ id: 'cs_paid' }] });
    stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error('session is complete'));

    const result = service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');
    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(result).rejects.toThrow('billing portal');
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('makes no Stripe list calls for a coop without a Stripe customer', async () => {
    prisma.coop.findUnique.mockResolvedValue(coopWith({ subscription: null }));
    stripe.customers.create.mockResolvedValue({ id: 'cus_new' });

    await service.createCheckoutSession('coop_1', 'ESSENTIALS', 'MONTHLY');

    expect(stripe.subscriptions.list).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.list).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
  });
});

describe('BillingService.upgradeToProfessional (#356)', () => {
  const PRICE_ENV = [
    'STRIPE_ESSENTIALS_MONTHLY_PRICE_ID',
    'STRIPE_ESSENTIALS_YEARLY_PRICE_ID',
    'STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID',
    'STRIPE_PROFESSIONAL_YEARLY_PRICE_ID',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};
  const prisma = { coop: { findUnique: jest.fn(), update: jest.fn() } };
  const stripe = { subscriptions: { retrieve: jest.fn(), update: jest.fn() } };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );
  const essentialsCoop = (extra: Record<string, unknown> = {}) => ({
    id: 'coop_1',
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    subscription: { stripeSubscriptionId: 'sub_1', status: 'ACTIVE' },
    ...extra,
  });
  const stripeSub = (priceId: string) => ({
    id: 'sub_1',
    metadata: { coopId: 'coop_1', plan: 'ESSENTIALS', billingPeriod: 'MONTHLY' },
    items: { data: [{ id: 'si_1', price: { id: priceId } }] },
  });

  beforeAll(() => {
    for (const key of PRICE_ENV) savedEnv[key] = process.env[key];
  });

  afterAll(() => {
    for (const key of PRICE_ENV) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.STRIPE_ESSENTIALS_MONTHLY_PRICE_ID = 'price_ess_monthly';
    process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID = 'price_ess_yearly';
    process.env.STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID = 'price_pro_monthly';
    process.env.STRIPE_PROFESSIONAL_YEARLY_PRICE_ID = 'price_pro_yearly';
    prisma.coop.findUnique.mockResolvedValue(essentialsCoop());
    stripe.subscriptions.update.mockResolvedValue({});
  });

  it.each([
    ['price_ess_monthly', 'price_pro_monthly'],
    ['price_ess_yearly', 'price_pro_yearly'],
  ])('moves %s to %s with an immediate prorated invoice', async (from, to) => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub(from));

    await expect(service.upgradeToProfessional('coop_1')).resolves.toEqual({ status: 'requested' });

    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
    expect(stripe.subscriptions.update).toHaveBeenCalledTimes(1);
    expect(stripe.subscriptions.update).toHaveBeenCalledWith('sub_1', {
      items: [{ id: 'si_1', price: to }],
      proration_behavior: 'always_invoice',
      payment_behavior: 'error_if_incomplete',
      metadata: { coopId: 'coop_1', plan: 'PROFESSIONAL', billingPeriod: 'MONTHLY' },
    });
    // The webhook (handleSubscriptionUpdated) moves coop.plan, not this call.
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('returns 400 and grants nothing when Stripe declines the prorated invoice', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub('price_ess_monthly'));
    stripe.subscriptions.update.mockRejectedValue(
      Object.assign(new Error('Your card was declined.'), { type: 'StripeCardError' }),
    );
    await expect(service.upgradeToProfessional('coop_1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('rethrows other Stripe errors', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub('price_ess_monthly'));
    stripe.subscriptions.update.mockRejectedValue(
      Object.assign(new Error('boom'), { type: 'StripeAPIError' }),
    );
    await expect(service.upgradeToProfessional('coop_1')).rejects.toThrow('boom');
  });

  it('returns 404 for an unknown coop', async () => {
    prisma.coop.findUnique.mockResolvedValue(null);
    await expect(service.upgradeToProfessional('nope')).rejects.toBeInstanceOf(NotFoundException);
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it.each([
    ['an invoiced coop', essentialsCoop({ billingMode: 'INVOICE' })],
    ['a FREE coop', essentialsCoop({ plan: 'FREE' })],
    ['a coop already on Professional', essentialsCoop({ plan: 'PROFESSIONAL' })],
    [
      'a PAST_DUE subscription',
      essentialsCoop({ subscription: { stripeSubscriptionId: 'sub_1', status: 'PAST_DUE' } }),
    ],
    [
      'the TRIALING checkout placeholder',
      essentialsCoop({ subscription: { stripeSubscriptionId: null, status: 'TRIALING' } }),
    ],
    ['a coop without a subscription', essentialsCoop({ subscription: null })],
  ])('refuses %s with 400 and does not call Stripe', async (_label, coop) => {
    prisma.coop.findUnique.mockResolvedValue(coop);

    await expect(service.upgradeToProfessional('coop_1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('refuses an unknown current price with 400', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub('price_legacy'));

    await expect(service.upgradeToProfessional('coop_1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it('refuses when the target Professional price is not configured', async () => {
    delete process.env.STRIPE_PROFESSIONAL_YEARLY_PRICE_ID;
    stripe.subscriptions.retrieve.mockResolvedValue(stripeSub('price_ess_yearly'));

    await expect(service.upgradeToProfessional('coop_1')).rejects.toThrow('PROFESSIONAL_YEARLY');
    expect(stripe.subscriptions.update).not.toHaveBeenCalled();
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
    customers: {
      create: jest.fn(),
      update: jest.fn(),
      listTaxIds: jest.fn(),
      createTaxId: jest.fn(),
      deleteTaxId: jest.fn(),
    },
    subscriptions: { list: jest.fn() },
    checkout: { sessions: { create: jest.fn(), list: jest.fn(), expire: jest.fn() } },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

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
    stripe.customers.listTaxIds.mockResolvedValue({ data: [] });
    stripe.subscriptions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
  });

  it('refuses an invoiced coop before any Stripe call', async () => {
    prisma.coop.findUnique.mockResolvedValue({
      id: 'coop_1',
      name: 'Coop',
      billingMode: 'INVOICE',
      subscription: null,
    });

    await expect(service.createCheckoutSession('coop_1', 'PROFESSIONAL', 'YEARLY')).rejects.toThrow(
      'billed by invoice',
    );
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('refuses a legacy FREE coop (Bronsgroen, Billberge, demo) before any Stripe call', async () => {
    prisma.coop.findUnique.mockResolvedValue({
      id: 'coop_1',
      name: 'Coop',
      plan: 'FREE',
      billingMode: 'STRIPE',
      subscription: null,
    });

    await expect(service.createCheckoutSession('coop_1', 'PROFESSIONAL', 'YEARLY')).rejects.toThrow(
      'Free plan',
    );
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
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
    customers: { update: jest.fn(), listTaxIds: jest.fn() },
    subscriptions: { list: jest.fn() },
    checkout: { sessions: { create: jest.fn(), list: jest.fn(), expire: jest.fn() } },
    billingPortal: { sessions: { create: jest.fn() } },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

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
    stripe.customers.listTaxIds.mockResolvedValue({ data: [] });
    stripe.subscriptions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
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

describe('BillingService system-admin billing override', () => {
  const freeCoop = {
    id: 'coop-bg',
    slug: 'bronsgroen',
    plan: 'FREE',
    billingMode: 'STRIPE',
    planLimitsEnforced: false,
    trialEndsAt: null,
  };
  const prisma = {
    coop: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    trialReminder: { deleteMany: jest.fn() },
  };
  const service = new BillingService(
    prisma as any,
    null,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.coop.findUnique.mockResolvedValue(freeCoop);
    prisma.coop.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: freeCoop.id,
      plan: data.plan ?? freeCoop.plan,
      billingMode: data.billingMode ?? freeCoop.billingMode,
      trialEndsAt: data.trialEndsAt ?? freeCoop.trialEndsAt,
    }));
  });

  it('writes plan and billingMode in one update and returns billingMode', async () => {
    const result = await service.adminUpdateBilling('coop-bg', {
      plan: 'PROFESSIONAL',
      billingMode: 'INVOICE',
    });

    expect(prisma.coop.update).toHaveBeenCalledTimes(1);
    expect(prisma.coop.update).toHaveBeenCalledWith({
      where: { id: 'coop-bg' },
      data: { plan: 'PROFESSIONAL', billingMode: 'INVOICE' },
      select: { id: true, plan: true, billingMode: true, trialEndsAt: true },
    });
    expect(result).toEqual({
      id: 'coop-bg',
      plan: 'PROFESSIONAL',
      billingMode: 'INVOICE',
      trialEndsAt: null,
    });
  });

  it('moves a FREE coop to invoiced Professional without read-only, limits or closed signup', async () => {
    const result = await service.adminUpdateBilling('coop-bg', {
      plan: 'PROFESSIONAL',
      billingMode: 'INVOICE',
    });
    const after = { ...freeCoop, ...result };

    expect(computeIsReadOnly({ ...after, subscription: null })).toBe(false);
    expect(isExemptFromPlanLimits(after)).toBe(true);
    expect(
      publicSignupClosed({
        plan: after.plan,
        slug: after.slug,
        billingMode: after.billingMode,
        trialEndsAt: after.trialEndsAt,
        subscriptionStatus: null,
        lapsedAt: null,
        now: new Date(),
      }),
    ).toBe(false);
  });

  it('refuses to move a FREE coop to a paid plan that would be read-only at once', async () => {
    await expect(service.adminUpdateBilling('coop-bg', { plan: 'PROFESSIONAL' })).rejects.toThrow(
      'read-only',
    );
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('refuses to switch an invoiced coop without a subscription back to STRIPE', async () => {
    prisma.coop.findUnique.mockResolvedValue({
      ...freeCoop,
      plan: 'PROFESSIONAL',
      billingMode: 'INVOICE',
      subscription: null,
    });

    await expect(service.adminUpdateBilling('coop-bg', { billingMode: 'STRIPE' })).rejects.toThrow(
      'read-only',
    );
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('clears the trial reminder markers when the trial end changes (#353)', async () => {
    await service.adminUpdateBilling('coop-bg', { plan: 'ESSENTIALS', extendTrialDays: 30 });
    expect(prisma.trialReminder.deleteMany).toHaveBeenCalledWith({ where: { coopId: 'coop-bg' } });
  });

  it('keeps the trial reminder markers when the trial end does not change', async () => {
    await service.adminUpdateBilling('coop-bg', { billingMode: 'INVOICE' });
    expect(prisma.trialReminder.deleteMany).not.toHaveBeenCalled();
  });

  it('moves a FREE coop to a paid plan with a running trial, without billingMode', async () => {
    await service.adminUpdateBilling('coop-bg', { plan: 'ESSENTIALS', extendTrialDays: 30 });

    const data = prisma.coop.update.mock.calls[0][0].data;
    expect(data.plan).toBe('ESSENTIALS');
    expect(data.billingMode).toBeUndefined();
    expect(data.trialEndsAt).toBeInstanceOf(Date);
  });
});

describe('BillingService checkout webhooks: async payments, upsert, duplicates (#357)', () => {
  const prisma = {
    subscription: { findUnique: jest.fn(), upsert: jest.fn() },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = {
    subscriptions: { retrieve: jest.fn() },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  function session(extra: Record<string, unknown> = {}) {
    return {
      id: 'cs_1',
      customer: 'cus_1',
      subscription: 'sub_1',
      payment_status: 'paid',
      metadata: { coopId: 'coop-1', plan: 'PROFESSIONAL', billingPeriod: 'MONTHLY' },
      ...extra,
    } as any;
  }

  function upsertArgs() {
    expect(prisma.subscription.upsert).toHaveBeenCalledTimes(1);
    return prisma.subscription.upsert.mock.calls[0][0];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      coopId: 'coop-1',
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: null,
      status: 'TRIALING',
      lapsedAt: null,
    });
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('active'));
  });

  it.each([
    ['paid', 'active', 'ACTIVE'],
    ['paid', 'trialing', 'ACTIVE'],
    ['no_payment_required', 'trialing', 'ACTIVE'],
  ])(
    'completed with payment_status %s and Stripe %s stores %s and writes the plan',
    async (paymentStatus, stripeStatus, expected) => {
      stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent(stripeStatus));

      await service.handleCheckoutCompleted(
        session({ payment_status: paymentStatus }),
        'completed',
      );

      expect(upsertArgs().update).toEqual(
        expect.objectContaining({ status: expected, lapsedAt: null, billingPeriod: 'MONTHLY' }),
      );
      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop-1' },
        data: { plan: 'PROFESSIONAL' },
      });
    },
  );

  it('completed with Stripe incomplete stores INCOMPLETE and leaves the plan alone', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('incomplete'));

    await service.handleCheckoutCompleted(session(), 'completed');

    expect(upsertArgs().update).toEqual(
      expect.objectContaining({ status: 'INCOMPLETE', lapsedAt: expect.any(Date) }),
    );
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('completed unpaid with Stripe incomplete stores INCOMPLETE and leaves the plan alone', async () => {
    stripe.subscriptions.retrieve.mockResolvedValue(subscriptionEvent('incomplete'));

    await service.handleCheckoutCompleted(session({ payment_status: 'unpaid' }), 'completed');

    expect(upsertArgs().update).toEqual(expect.objectContaining({ status: 'INCOMPLETE' }));
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('completed unpaid with Stripe active stores ACTIVE: Stripe status is the source of truth', async () => {
    await service.handleCheckoutCompleted(session({ payment_status: 'unpaid' }), 'completed');

    expect(upsertArgs().update).toEqual(expect.objectContaining({ status: 'ACTIVE' }));
    expect(prisma.coop.update).toHaveBeenCalledWith({
      where: { id: 'coop-1' },
      data: { plan: 'PROFESSIONAL' },
    });
  });

  it('records nothing when the coop no longer exists', async () => {
    prisma.coop.findUnique.mockResolvedValue(null);

    await expect(service.handleCheckoutCompleted(session(), 'completed')).resolves.toBeUndefined();

    expect(prisma.subscription.upsert).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it('async_payment_succeeded stores ACTIVE and writes the plan', async () => {
    await service.handleCheckoutCompleted(session(), 'async_succeeded');

    expect(upsertArgs().update).toEqual(
      expect.objectContaining({ status: 'ACTIVE', lapsedAt: null, stripeSubscriptionId: 'sub_1' }),
    );
    expect(prisma.coop.update).toHaveBeenCalledWith({
      where: { id: 'coop-1' },
      data: { plan: 'PROFESSIONAL' },
    });
  });

  it('async_payment_failed stores PAST_DUE with a lapse and leaves the plan alone', async () => {
    await service.handleCheckoutCompleted(session({ payment_status: 'unpaid' }), 'async_failed');

    expect(upsertArgs().update).toEqual(
      expect.objectContaining({ status: 'PAST_DUE', lapsedAt: expect.any(Date) }),
    );
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('async_payment_failed keeps an existing lapse instant', async () => {
    const lapsedAt = new Date('2026-11-01T00:00:00.000Z');
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      stripeSubscriptionId: 'sub_1',
      status: 'INCOMPLETE',
      lapsedAt,
    });

    await service.handleCheckoutCompleted(session(), 'async_failed');

    expect(upsertArgs().update).toEqual(expect.objectContaining({ status: 'PAST_DUE', lapsedAt }));
  });

  it('creates the row when none exists, instead of throwing and leaving Stripe retrying', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    await expect(service.handleCheckoutCompleted(session(), 'completed')).resolves.toBeUndefined();

    const args = upsertArgs();
    expect(args.where).toEqual({ coopId: 'coop-1' });
    expect(args.create).toEqual(
      expect.objectContaining({
        coopId: 'coop-1',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        status: 'ACTIVE',
        billingPeriod: 'MONTHLY',
        stripePriceId: 'price_1',
        currentPeriodStart: new Date(1_700_000_000 * 1000),
        currentPeriodEnd: new Date(1_700_086_400 * 1000),
      }),
    );
  });

  it('takes the customer from the Stripe subscription when the session has none', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    await service.handleCheckoutCompleted(session({ customer: null }), 'completed');

    expect(upsertArgs().create).toEqual(expect.objectContaining({ stripeCustomerId: 'cus_1' }));
  });

  it('returns quietly with no row and no customer id anywhere', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);
    stripe.subscriptions.retrieve.mockResolvedValue({
      ...subscriptionEvent('active'),
      customer: null,
    });

    await expect(
      service.handleCheckoutCompleted(session({ customer: null }), 'completed'),
    ).resolves.toBeUndefined();
    expect(prisma.subscription.upsert).not.toHaveBeenCalled();
  });

  it('leaves billingPeriod out when the metadata has no valid period', async () => {
    await service.handleCheckoutCompleted(
      session({ metadata: { coopId: 'coop-1', billingPeriod: 'WEEKLY' } }),
      'completed',
    );

    expect('billingPeriod' in upsertArgs().update).toBe(false);
  });

  it.each(['ACTIVE', 'PAST_DUE', 'INCOMPLETE'])(
    'never overwrites a different live (%s) subscription and raises an alert',
    async (status) => {
      const Sentry = jest.requireMock('@sentry/nestjs') as { captureMessage: jest.Mock };
      prisma.subscription.findUnique.mockResolvedValue({
        id: 'row-1',
        stripeSubscriptionId: 'sub_first',
        status,
        lapsedAt: null,
      });
      const logSpy = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined);

      await service.handleCheckoutCompleted(session({ subscription: 'sub_second' }), 'completed');

      expect(prisma.subscription.upsert).not.toHaveBeenCalled();
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
      const [logLine] = logSpy.mock.calls[0];
      expect(logLine).toContain('coop-1');
      expect(logLine).toContain('sub_first');
      expect(logLine).toContain('sub_second');
      expect(Sentry.captureMessage).toHaveBeenCalledWith(logLine, 'error');
      logSpy.mockRestore();
    },
  );

  it('replaces a CANCELED earlier subscription', async () => {
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      stripeSubscriptionId: 'sub_first',
      status: 'CANCELED',
      lapsedAt: new Date('2026-10-01T00:00:00.000Z'),
    });

    await service.handleCheckoutCompleted(session({ subscription: 'sub_second' }), 'completed');

    expect(upsertArgs().update).toEqual(
      expect.objectContaining({
        stripeSubscriptionId: 'sub_second',
        status: 'ACTIVE',
        lapsedAt: null,
      }),
    );
  });
});

describe('BillingService.handleSubscriptionUpdated reads Stripe fresh (#357)', () => {
  const prisma = {
    subscription: { findUnique: jest.fn(), update: jest.fn() },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = { subscriptions: { retrieve: jest.fn() } };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    prisma.subscription.findUnique.mockResolvedValue({
      id: 'row-1',
      coopId: 'coop-1',
      lapsedAt: null,
    });
  });

  it('a stale active payload cannot overwrite the current past_due state', async () => {
    const fresh = { ...subscriptionEvent('past_due'), cancel_at_period_end: true };
    stripe.subscriptions.retrieve.mockResolvedValue(fresh);

    await service.handleSubscriptionUpdated(subscriptionEvent('active') as any);

    expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: expect.objectContaining({
        status: 'PAST_DUE',
        lapsedAt: expect.any(Date),
        cancelAtPeriodEnd: true,
      }),
    });
  });

  it('makes no Stripe call for a subscription we do not know', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    await service.handleSubscriptionUpdated(subscriptionEvent('active') as any);

    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
    expect(prisma.subscription.update).not.toHaveBeenCalled();
  });
});

describe('BillingService.handleInvoicePaymentActionRequired (#357)', () => {
  const savedFrontendUrl = process.env.FRONTEND_URL;
  const prisma = {
    subscription: { findUnique: jest.fn() },
    coop: { findUnique: jest.fn() },
    coopAdmin: { findMany: jest.fn() },
  };
  const emailService = { sendPaymentActionRequired: jest.fn() };
  const service = new BillingService(
    prisma as any,
    null,
    new AppUrlService(),
    { check: jest.fn() } as any,
    emailService as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );
  const invoice = (extra: Record<string, unknown> = {}) =>
    ({
      parent: { subscription_details: { subscription: 'sub_1' } },
      hosted_invoice_url: 'https://invoice.stripe.test/i/1',
      ...extra,
    }) as any;
  const coop = (extra: Record<string, unknown> = {}) => ({
    id: 'coop-1',
    name: 'Zon & Co',
    slug: 'zon',
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    active: true,
    customDomain: null,
    customDomainStatus: 'NONE',
    ...extra,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://opencoop.be/';
    prisma.subscription.findUnique.mockResolvedValue({ coopId: 'coop-1' });
    prisma.coop.findUnique.mockResolvedValue(coop());
    prisma.coopAdmin.findMany.mockResolvedValue([
      { user: { email: 'an@zon.be', preferredLanguage: 'fr' } },
      { user: { email: 'bart@zon.be', preferredLanguage: null } },
    ]);
    emailService.sendPaymentActionRequired.mockResolvedValue(undefined);
  });

  afterAll(() => {
    if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = savedFrontendUrl;
  });

  it('emails every coop admin the hosted invoice link in their language', async () => {
    await service.handleInvoicePaymentActionRequired(invoice());

    expect(prisma.subscription.findUnique).toHaveBeenCalledWith({
      where: { stripeSubscriptionId: 'sub_1' },
      select: { coopId: true },
    });
    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledTimes(2);
    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledWith('coop-1', 'an@zon.be', {
      language: 'fr',
      coopName: 'Zon & Co',
      actionUrl: 'https://invoice.stripe.test/i/1',
    });
    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledWith('coop-1', 'bart@zon.be', {
      language: 'nl',
      coopName: 'Zon & Co',
      actionUrl: 'https://invoice.stripe.test/i/1',
    });
  });

  it('falls back to the billing page confirmation flow when the invoice has no hosted link', async () => {
    await service.handleInvoicePaymentActionRequired(invoice({ hosted_invoice_url: null }));

    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledWith(
      'coop-1',
      'an@zon.be',
      expect.objectContaining({
        actionUrl: 'https://opencoop.be/fr/dashboard/admin/billing?action=confirm-payment',
      }),
    );
    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledWith(
      'coop-1',
      'bart@zon.be',
      expect.objectContaining({
        actionUrl: 'https://opencoop.be/nl/dashboard/admin/billing?action=confirm-payment',
      }),
    );
  });

  it.each([
    ['a FREE coop', { plan: 'FREE' }],
    ['an invoiced coop', { billingMode: 'INVOICE' }],
    ['the demo coop', { slug: DEMO_COOP_SLUG }],
  ])('emails nobody for %s', async (_label, extra) => {
    prisma.coop.findUnique.mockResolvedValue(coop(extra));

    await service.handleInvoicePaymentActionRequired(invoice());

    expect(prisma.coopAdmin.findMany).not.toHaveBeenCalled();
    expect(emailService.sendPaymentActionRequired).not.toHaveBeenCalled();
  });

  it('emails nobody for an unknown subscription', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    await service.handleInvoicePaymentActionRequired(invoice());

    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
    expect(emailService.sendPaymentActionRequired).not.toHaveBeenCalled();
  });

  it('emails nobody for an invoice without a subscription', async () => {
    await service.handleInvoicePaymentActionRequired(invoice({ parent: null }));

    expect(prisma.subscription.findUnique).not.toHaveBeenCalled();
    expect(emailService.sendPaymentActionRequired).not.toHaveBeenCalled();
  });

  it('keeps emailing the other admins when one send fails', async () => {
    const Sentry = jest.requireMock('@sentry/nestjs') as { captureException: jest.Mock };
    const failure = new Error('smtp down');
    emailService.sendPaymentActionRequired.mockRejectedValueOnce(failure);
    const logSpy = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);

    await expect(service.handleInvoicePaymentActionRequired(invoice())).resolves.toBeUndefined();

    expect(emailService.sendPaymentActionRequired).toHaveBeenCalledTimes(2);
    expect(Sentry.captureException).toHaveBeenCalledWith(failure);
    logSpy.mockRestore();
  });
});

describe('BillingService.createPaymentConfirmationLink (3-D Secure)', () => {
  const savedFrontendUrl = process.env.FRONTEND_URL;
  const prisma = {
    coop: { findUnique: jest.fn() },
    subscription: { findUnique: jest.fn() },
  };
  const stripe = {
    invoices: { list: jest.fn() },
    billingPortal: { sessions: { create: jest.fn() } },
  };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    {
      check: jest.fn(),
    } as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );
  const invoice = (
    id: string,
    created: number,
    subscription: string | null,
    url: string | null,
  ) => ({
    id,
    created,
    hosted_invoice_url: url,
    parent: subscription ? { subscription_details: { subscription } } : null,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://opencoop.be';
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    prisma.subscription.findUnique.mockResolvedValue({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
    });
    stripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://portal.test/s' });
  });

  afterAll(() => {
    if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = savedFrontendUrl;
  });

  it('returns the newest open invoice of the stored subscription', async () => {
    stripe.invoices.list.mockResolvedValue({
      data: [
        invoice('in_other_newest', 400, 'sub_other', 'https://pay.test/other'),
        invoice('in_sub_old', 100, 'sub_1', 'https://pay.test/old'),
        invoice('in_sub_new', 300, 'sub_1', 'https://pay.test/new'),
        invoice('in_sub_no_url', 500, 'sub_1', null),
      ],
    });

    await expect(service.createPaymentConfirmationLink('coop_1')).resolves.toEqual({
      url: 'https://pay.test/new',
      kind: 'invoice',
    });
    expect(stripe.invoices.list).toHaveBeenCalledWith({
      customer: 'cus_1',
      status: 'open',
      limit: 10,
    });
    expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it('takes the newest open invoice of the customer when none matches the subscription', async () => {
    stripe.invoices.list.mockResolvedValue({
      data: [
        invoice('in_a', 100, 'sub_other', 'https://pay.test/a'),
        invoice('in_b', 200, null, 'https://pay.test/b'),
      ],
    });

    await expect(service.createPaymentConfirmationLink('coop_1')).resolves.toEqual({
      url: 'https://pay.test/b',
      kind: 'invoice',
    });
  });

  it('falls back to the billing portal when no open invoice has a hosted page', async () => {
    stripe.invoices.list.mockResolvedValue({ data: [invoice('in_a', 100, 'sub_1', null)] });

    await expect(service.createPaymentConfirmationLink('coop_1')).resolves.toEqual({
      url: 'https://portal.test/s',
      kind: 'portal',
    });
    expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith({
      customer: 'cus_1',
      return_url: 'https://opencoop.be/dashboard/admin/billing',
    });
  });

  it('returns 404 without a subscription row', async () => {
    prisma.subscription.findUnique.mockResolvedValue(null);

    const result = service.createPaymentConfirmationLink('coop_1');
    await expect(result).rejects.toBeInstanceOf(NotFoundException);
    await expect(result).rejects.toThrow('No subscription found for this cooperative');
    expect(stripe.invoices.list).not.toHaveBeenCalled();
  });

  it.each([
    [{ plan: 'ESSENTIALS', billingMode: 'INVOICE' }, 'billed by invoice'],
    [{ plan: 'FREE', billingMode: 'STRIPE' }, 'Free plan'],
  ])('refuses %p before any Stripe call', async (coop, message) => {
    prisma.coop.findUnique.mockResolvedValue(coop);

    const result = service.createPaymentConfirmationLink('coop_1');
    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    await expect(result).rejects.toThrow(message);
    expect(stripe.invoices.list).not.toHaveBeenCalled();
  });
});
