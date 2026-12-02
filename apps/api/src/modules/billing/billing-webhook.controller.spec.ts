import { BadRequestException, ConflictException } from '@nestjs/common';
import { BillingWebhookController } from './billing-webhook.controller';

describe('BillingWebhookController', () => {
  const billing = {
    handleCheckoutCompleted: jest.fn(),
    handleInvoicePaid: jest.fn(),
    handleInvoicePaymentFailed: jest.fn(),
    handleInvoicePaymentActionRequired: jest.fn(),
    handleSubscriptionUpdated: jest.fn(),
    handleSubscriptionDeleted: jest.fn(),
  };
  const stripe = {
    webhooks: { constructEvent: jest.fn() },
  };
  const controller = new BillingWebhookController(billing as any, stripe as any);
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;

  beforeAll(() => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  });

  afterAll(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects a bad signature without echoing the Stripe error', async () => {
    stripe.webhooks.constructEvent.mockImplementation(() => {
      throw new Error(
        'No signatures found matching the expected signature for payload. Are you passing the raw request body?',
      );
    });
    const req = { rawBody: Buffer.from('{}') } as any;

    await expect(controller.handleWebhook(req, 'bad')).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.handleWebhook(req, 'bad')).rejects.toThrow(
      'Webhook signature verification failed',
    );
    await expect(controller.handleWebhook(req, 'bad')).rejects.not.toThrow(/raw request body/);
  });

  it('dispatches invoice.payment_failed to the billing service', async () => {
    const invoice = { id: 'in_1' };
    stripe.webhooks.constructEvent.mockReturnValue({
      type: 'invoice.payment_failed',
      data: { object: invoice },
    });

    await expect(
      controller.handleWebhook({ rawBody: Buffer.from('{}') } as any, 'sig'),
    ).resolves.toEqual({ received: true });
    expect(billing.handleInvoicePaymentFailed).toHaveBeenCalledWith(invoice);
  });

  it.each([
    ['checkout.session.completed', 'completed'],
    ['checkout.session.async_payment_succeeded', 'async_succeeded'],
    ['checkout.session.async_payment_failed', 'async_failed'],
  ])('dispatches %s to handleCheckoutCompleted with outcome %s', async (type, outcome) => {
    const session = { id: 'cs_1' };
    stripe.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type,
      data: { object: session },
    });

    await expect(
      controller.handleWebhook({ rawBody: Buffer.from('{}') } as any, 'sig'),
    ).resolves.toEqual({ received: true });
    expect(billing.handleCheckoutCompleted).toHaveBeenCalledWith(session, outcome);
  });

  it('dispatches invoice.payment_action_required to the billing service', async () => {
    const invoice = { id: 'in_1' };
    stripe.webhooks.constructEvent.mockReturnValue({
      id: 'evt_1',
      type: 'invoice.payment_action_required',
      data: { object: invoice },
    });

    await controller.handleWebhook({ rawBody: Buffer.from('{}') } as any, 'sig');
    expect(billing.handleInvoicePaymentActionRequired).toHaveBeenCalledWith(invoice);
  });

  describe('event dedup', () => {
    // Behaves like the Redis store: processing marker, then done.
    const state = new Map<string, 'processing' | 'done'>();
    const dedup = {
      claim: jest.fn(async (id: string) => {
        const current = state.get(id);
        if (!current) {
          state.set(id, 'processing');
          return 'claimed' as const;
        }
        return current === 'done' ? ('done' as const) : ('in_flight' as const);
      }),
      complete: jest.fn(async (id: string) => {
        state.set(id, 'done');
      }),
      release: jest.fn(async (id: string) => {
        state.delete(id);
      }),
    };
    const deduped = new BillingWebhookController(billing as any, stripe as any, dedup);
    const req = { rawBody: Buffer.from('{}') } as any;

    beforeEach(() => {
      state.clear();
      stripe.webhooks.constructEvent.mockReturnValue({
        id: 'evt_dup',
        type: 'invoice.payment_failed',
        data: { object: { id: 'in_1' } },
      });
    });

    it('runs a claimed event, then marks it done', async () => {
      await expect(deduped.handleWebhook(req, 'sig')).resolves.toEqual({ received: true });

      expect(billing.handleInvoicePaymentFailed).toHaveBeenCalledTimes(1);
      expect(dedup.complete).toHaveBeenCalledWith('evt_dup');
      expect(dedup.release).not.toHaveBeenCalled();
    });

    it('acknowledges a redelivery of a done event without running it', async () => {
      await deduped.handleWebhook(req, 'sig');
      await expect(deduped.handleWebhook(req, 'sig')).resolves.toEqual({ received: true });

      expect(billing.handleInvoicePaymentFailed).toHaveBeenCalledTimes(1);
    });

    it('answers 409 for an event another delivery is processing, so Stripe retries later', async () => {
      state.set('evt_dup', 'processing');

      await expect(deduped.handleWebhook(req, 'sig')).rejects.toBeInstanceOf(ConflictException);
      expect(billing.handleInvoicePaymentFailed).not.toHaveBeenCalled();
      expect(dedup.complete).not.toHaveBeenCalled();
      expect(dedup.release).not.toHaveBeenCalled();
    });

    it('releases the claim when the handler fails, so the retry runs again', async () => {
      billing.handleInvoicePaymentFailed.mockRejectedValueOnce(new Error('db down'));

      await expect(deduped.handleWebhook(req, 'sig')).rejects.toThrow('db down');
      expect(dedup.release).toHaveBeenCalledWith('evt_dup');
      expect(dedup.complete).not.toHaveBeenCalled();

      await expect(deduped.handleWebhook(req, 'sig')).resolves.toEqual({ received: true });
      expect(billing.handleInvoicePaymentFailed).toHaveBeenCalledTimes(2);
    });

    it('claims nothing when the signature is bad', async () => {
      stripe.webhooks.constructEvent.mockImplementation(() => {
        throw new Error('bad');
      });

      await expect(deduped.handleWebhook(req, 'bad')).rejects.toBeInstanceOf(BadRequestException);
      expect(dedup.claim).not.toHaveBeenCalled();
    });
  });
});
