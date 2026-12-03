import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import Stripe from 'stripe';
import { BillingService, customerAddressFrom, prefillVatNumber } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { REVERSE_CHARGE_CUSTOM_FIELD, REVERSE_CHARGE_FOOTER } from './reverse-charge';

/** Issue #351: billing address, VAT number and reverse charge at checkout. */
describe('BillingService checkout VAT treatment (#351)', () => {
  const ENV_KEYS = [
    'STRIPE_TAX_RATE_ID',
    'STRIPE_REVERSE_CHARGE_TAX_RATE_ID',
    'STRIPE_ESSENTIALS_YEARLY_PRICE_ID',
  ] as const;
  const savedEnv: Record<string, string | undefined> = {};

  const prisma = {
    coop: { findUnique: jest.fn(), update: jest.fn() },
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
  const vies = { check: jest.fn() };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    vies as any,
    {} as any,
    { log: jest.fn() } as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  const coop = (overrides: Record<string, unknown> = {}) => ({
    id: 'coop_1',
    name: 'Zonnecoop',
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    country: 'BE',
    coopAddress: { street: 'Kerkstraat', number: '1', postalCode: '9000', city: 'Gent' },
    subscription: { stripeCustomerId: 'cus_1' },
    ...overrides,
  });

  const approvedFor = (vat: string) => ({
    reverseChargeApprovedVat: vat,
    reverseChargeApprovedAt: new Date('2026-12-01T00:00:00Z'),
    reverseChargeApprovedById: 'admin_1',
  });

  const checkout = (details: { country?: string; vatNumber?: string }) =>
    service.createCheckoutSession('coop_1', 'ESSENTIALS', 'YEARLY', details);
  const sessionPayload = () => stripe.checkout.sessions.create.mock.calls[0][0];
  const customerUpdate = () => stripe.customers.update.mock.calls[0][1];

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
    process.env.STRIPE_TAX_RATE_ID = 'txr_btw21';
    process.env.STRIPE_REVERSE_CHARGE_TAX_RATE_ID = 'txr_reverse0';
    process.env.STRIPE_ESSENTIALS_YEARLY_PRICE_ID = 'price_ess_yearly';
    prisma.coop.findUnique.mockResolvedValue(coop());
    stripe.customers.create.mockResolvedValue({ id: 'cus_new' });
    stripe.customers.listTaxIds.mockResolvedValue({ data: [] });
    stripe.subscriptions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });
  });

  function expectRate(rate: string) {
    const payload = sessionPayload();
    expect(payload.line_items).toEqual([
      { price: 'price_ess_yearly', quantity: 1, tax_rates: [rate] },
    ]);
    expect(payload.subscription_data.default_tax_rates).toEqual([rate]);
    expect(payload.automatic_tax).toBeUndefined();
  }

  function expectNoStripeWrites() {
    expect(stripe.customers.create).not.toHaveBeenCalled();
    expect(stripe.customers.update).not.toHaveBeenCalled();
    expect(stripe.customers.createTaxId).not.toHaveBeenCalled();
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  }

  describe('BE customer', () => {
    it('charges 21% and attaches the Belgian VAT number without asking VIES', async () => {
      await checkout({ country: 'BE', vatNumber: '0123.456.789' });

      expectRate('txr_btw21');
      expect(vies.check).not.toHaveBeenCalled();
      expect(stripe.customers.createTaxId).toHaveBeenCalledWith('cus_1', {
        type: 'eu_vat',
        value: 'BE0123456789',
      });
      expect(customerUpdate().tax_exempt).toBe('none');
      expect(sessionPayload().metadata).toEqual(
        expect.objectContaining({ taxCountry: 'BE', vatTreatment: 'DOMESTIC' }),
      );
    });

    it('charges 21% without a VAT number and uses the coop country when none is sent', async () => {
      await checkout({});

      expectRate('txr_btw21');
      expect(stripe.customers.createTaxId).not.toHaveBeenCalled();
    });
  });

  describe('EU customer outside BE with a VIES-valid, approved VAT number (#366)', () => {
    beforeEach(() => vies.check.mockResolvedValue('VALID'));

    it('uses the 0% reverse-charge rate and marks the customer reverse', async () => {
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('NL123456789B01')));
      await checkout({ country: 'nl', vatNumber: 'nl 1234.56789.B01' });

      expect(vies.check).toHaveBeenCalledWith('NL123456789B01');
      expectRate('txr_reverse0');
      expect(customerUpdate().tax_exempt).toBe('reverse');
      expect(sessionPayload().metadata).toEqual(
        expect.objectContaining({ taxCountry: 'NL', vatTreatment: 'REVERSE_CHARGE' }),
      );
      expect(stripe.customers.createTaxId).toHaveBeenCalledWith('cus_1', {
        type: 'eu_vat',
        value: 'NL123456789B01',
      });
    });

    it('puts the reverse-charge note on the invoices (custom field and footer)', async () => {
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('DE123456789')));
      await checkout({ country: 'DE', vatNumber: 'DE123456789' });

      expect(customerUpdate().invoice_settings).toEqual({
        custom_fields: [REVERSE_CHARGE_CUSTOM_FIELD],
        footer: REVERSE_CHARGE_FOOTER,
      });
      expect(REVERSE_CHARGE_CUSTOM_FIELD.value).toContain('Reverse charge');
      expect(REVERSE_CHARGE_CUSTOM_FIELD.value).toContain('BTW verlegd');
      expect(REVERSE_CHARGE_CUSTOM_FIELD.value.length).toBeLessThanOrEqual(140);
      expect(REVERSE_CHARGE_CUSTOM_FIELD.name.length).toBeLessThanOrEqual(40);
      for (const phrase of [
        'Reverse charge',
        'BTW verlegd',
        'Autoliquidation',
        'Steuerschuldnerschaft',
      ]) {
        expect(REVERSE_CHARGE_FOOTER).toContain(phrase);
      }
    });

    it('sends a Greek number to VIES with the EL prefix', async () => {
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('EL123456789')));
      await checkout({ country: 'GR', vatNumber: '123456789' });

      expect(vies.check).toHaveBeenCalledWith('EL123456789');
      expectRate('txr_reverse0');
    });

    it('refuses without any Stripe write when the reverse-charge rate is not configured', async () => {
      delete process.env.STRIPE_REVERSE_CHARGE_TAX_RATE_ID;
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('NL123456789B01')));

      await expect(checkout({ country: 'NL', vatNumber: 'NL123456789B01' })).rejects.toThrow(
        'STRIPE_REVERSE_CHARGE_TAX_RATE_ID',
      );
      expectNoStripeWrites();
    });

    it('does not touch the approval request fields', async () => {
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('NL123456789B01')));
      await checkout({ country: 'NL', vatNumber: 'NL123456789B01' });

      expect(prisma.coop.update).not.toHaveBeenCalled();
    });
  });

  describe('EU customer outside BE with a VIES-valid number that is not approved (#366)', () => {
    beforeEach(() => vies.check.mockResolvedValue('VALID'));

    function expectPending21() {
      expectRate('txr_btw21');
      expect(customerUpdate().tax_exempt).toBe('none');
      expect(customerUpdate().invoice_settings).toEqual({ custom_fields: '', footer: '' });
      expect(sessionPayload().metadata).toEqual(
        expect.objectContaining({ taxCountry: 'NL', vatTreatment: 'EU_PENDING_APPROVAL' }),
      );
    }

    it('still opens the 21% checkout when the request cannot be stored', async () => {
      prisma.coop.update.mockRejectedValueOnce(new Error('db down'));

      await expect(checkout({ country: 'NL', vatNumber: 'NL123456789B01' })).resolves.toEqual({
        url: 'https://checkout.test/s',
      });
      expectPending21();
    });

    it('charges 21% and records the number as a request for approval', async () => {
      await checkout({ country: 'NL', vatNumber: 'NL123456789B01' });

      expectPending21();
      expect(stripe.customers.createTaxId).toHaveBeenCalledWith('cus_1', {
        type: 'eu_vat',
        value: 'NL123456789B01',
      });
      expect(prisma.coop.update).toHaveBeenCalledTimes(1);
      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop_1' },
        data: {
          reverseChargeRequestedVat: 'NL123456789B01',
          reverseChargeRequestedAt: expect.any(Date),
        },
      });
    });

    it('keeps the first request time when the same number is requested again', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({
          reverseChargeRequestedVat: 'NL123456789B01',
          reverseChargeRequestedAt: new Date('2026-11-01T00:00:00Z'),
        }),
      );

      await checkout({ country: 'NL', vatNumber: 'nl 1234.56789.B01' });

      expectPending21();
      expect(prisma.coop.update).not.toHaveBeenCalled();
    });

    it('charges 21% and overwrites the request when another number was approved', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({
          ...approvedFor('NL999999999B01'),
          reverseChargeRequestedVat: 'NL999999999B01',
          reverseChargeRequestedAt: new Date('2026-11-01T00:00:00Z'),
        }),
      );

      await checkout({ country: 'NL', vatNumber: 'NL123456789B01' });

      expectPending21();
      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop_1' },
        data: {
          reverseChargeRequestedVat: 'NL123456789B01',
          reverseChargeRequestedAt: expect.any(Date),
        },
      });
    });

    it('treats an approved number without an approval date as not approved', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({ reverseChargeApprovedVat: 'NL123456789B01', reverseChargeApprovedAt: null }),
      );

      await checkout({ country: 'NL', vatNumber: 'NL123456789B01' });

      expectPending21();
    });

    it('still needs the 21% rate only, not the reverse-charge rate', async () => {
      delete process.env.STRIPE_REVERSE_CHARGE_TAX_RATE_ID;

      await checkout({ country: 'NL', vatNumber: 'NL123456789B01' });

      expectPending21();
    });
  });

  describe('approval never overrides VIES (#366)', () => {
    beforeEach(() => {
      prisma.coop.findUnique.mockResolvedValue(coop(approvedFor('NL123456789B01')));
    });

    it('refuses an approved number that VIES rejects', async () => {
      vies.check.mockResolvedValue('INVALID');

      const err = await checkout({ country: 'NL', vatNumber: 'NL123456789B01' }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'VAT_NUMBER_INVALID' }));
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expectNoStripeWrites();
    });

    it('answers 503 when VIES does not answer, even for an approved number', async () => {
      vies.check.mockResolvedValue('UNAVAILABLE');

      const err = await checkout({ country: 'NL', vatNumber: 'NL123456789B01' }).catch((e) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expectNoStripeWrites();
    });
  });

  describe('EU customer outside BE without a valid VAT number', () => {
    it('charges 21% when no VAT number is given, without the reverse-charge note', async () => {
      await checkout({ country: 'FR' });

      expect(vies.check).not.toHaveBeenCalled();
      expectRate('txr_btw21');
      expect(customerUpdate().tax_exempt).toBe('none');
      expect(customerUpdate().invoice_settings).toEqual({ custom_fields: '', footer: '' });
      expect(sessionPayload().metadata.vatTreatment).toBe('EU_NO_VALID_VAT');
      expect(prisma.coop.update).not.toHaveBeenCalled();
    });

    it('refuses a number VIES rejects (VAT_NUMBER_INVALID) so the admin can fix it', async () => {
      vies.check.mockResolvedValue('INVALID');

      const err = await checkout({ country: 'NL', vatNumber: 'NL123456789B01' }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'VAT_NUMBER_INVALID' }));
      expectNoStripeWrites();
    });

    it.each([
      ['NL', 'NL12345'],
      ['NL', 'DE123456789'],
      ['DE', 'not a vat number'],
    ])('refuses a malformed number for %s (%s) without asking VIES', async (country, vatNumber) => {
      const err = await checkout({ country, vatNumber }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'VAT_NUMBER_INVALID' }));
      expect(vies.check).not.toHaveBeenCalled();
      expectNoStripeWrites();
    });

    it('answers 503 VAT_CHECK_UNAVAILABLE when VIES does not answer, never charging a guess', async () => {
      vies.check.mockResolvedValue('UNAVAILABLE');

      const err = await checkout({ country: 'NL', vatNumber: 'NL123456789B01' }).catch((e) => e);
      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'VAT_CHECK_UNAVAILABLE' }));
      expectNoStripeWrites();
    });
  });

  describe('customer outside the EU', () => {
    it.each(['US', 'CH', 'GB'])(
      'refuses %s with 422 BILLING_COUNTRY_NOT_SUPPORTED',
      async (country) => {
        const warn = jest
          .spyOn((service as any).logger, 'warn')
          .mockImplementation(() => undefined);

        const err = await checkout({ country, vatNumber: 'X' }).catch((e) => e);
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        expect(err.getResponse()).toEqual(
          expect.objectContaining({ code: 'BILLING_COUNTRY_NOT_SUPPORTED' }),
        );
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(country));
        expect(vies.check).not.toHaveBeenCalled();
        expectNoStripeWrites();
      },
    );

    it('refuses a non-EU coop country when the admin sends no country', async () => {
      prisma.coop.findUnique.mockResolvedValue(coop({ country: 'CH' }));

      await expect(checkout({})).rejects.toBeInstanceOf(UnprocessableEntityException);
      expectNoStripeWrites();
    });
  });

  describe('checkout session and customer prefill', () => {
    it('collects billing address and VAT ID in Checkout and saves them on the customer', async () => {
      await checkout({ country: 'BE' });

      const payload = sessionPayload();
      expect(payload.customer).toBe('cus_1');
      expect(payload.billing_address_collection).toBe('required');
      expect(payload.tax_id_collection).toEqual({ enabled: true });
      expect(payload.customer_update).toEqual({ name: 'auto', address: 'auto' });
      expect(payload.subscription_data.metadata).toEqual(payload.metadata);
    });

    it('prefills an existing customer with name and coop address in the billing country', async () => {
      await checkout({ country: 'BE' });

      expect(stripe.customers.update).toHaveBeenCalledWith(
        'cus_1',
        expect.objectContaining({
          name: 'Zonnecoop',
          address: { country: 'BE', line1: 'Kerkstraat 1', postal_code: '9000', city: 'Gent' },
        }),
      );
      expect(stripe.customers.create).not.toHaveBeenCalled();
    });

    it('creates a new customer with the same prefill and reverse-charge settings', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({ subscription: null, coopAddress: null, ...approvedFor('LU12345678') }),
      );
      vies.check.mockResolvedValue('VALID');

      await checkout({ country: 'LU', vatNumber: 'LU12345678' });

      expect(stripe.customers.create).toHaveBeenCalledWith({
        name: 'Zonnecoop',
        address: { country: 'LU' },
        tax_exempt: 'reverse',
        invoice_settings: {
          custom_fields: [REVERSE_CHARGE_CUSTOM_FIELD],
          footer: REVERSE_CHARGE_FOOTER,
        },
        metadata: { coopId: 'coop_1' },
      });
      expect(stripe.customers.update).not.toHaveBeenCalled();
      expect(stripe.customers.createTaxId).toHaveBeenCalledWith('cus_new', {
        type: 'eu_vat',
        value: 'LU12345678',
      });
      expect(sessionPayload().customer).toBe('cus_new');
    });

    it('replaces an old EU VAT ID and keeps a matching one', async () => {
      stripe.customers.listTaxIds.mockResolvedValue({
        data: [
          { id: 'txi_old', type: 'eu_vat', value: 'BE0999999999' },
          { id: 'txi_other', type: 'ch_vat', value: 'CHE123456789MWST' },
        ],
      });

      await checkout({ country: 'BE', vatNumber: 'BE0123456789' });

      expect(stripe.customers.deleteTaxId).toHaveBeenCalledTimes(1);
      expect(stripe.customers.deleteTaxId).toHaveBeenCalledWith('cus_1', 'txi_old');
      expect(stripe.customers.createTaxId).toHaveBeenCalledTimes(1);

      jest.clearAllMocks();
      stripe.customers.listTaxIds.mockResolvedValue({
        data: [{ id: 'txi_same', type: 'eu_vat', value: 'BE0123456789' }],
      });
      stripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.test/s' });

      await checkout({ country: 'BE', vatNumber: 'BE0123456789' });
      expect(stripe.customers.deleteTaxId).not.toHaveBeenCalled();
      expect(stripe.customers.createTaxId).not.toHaveBeenCalled();
    });

    it('removes the EU VAT ID when the admin clears the VAT number', async () => {
      stripe.customers.listTaxIds.mockResolvedValue({
        data: [{ id: 'txi_old', type: 'eu_vat', value: 'BE0123456789' }],
      });

      await checkout({ country: 'BE', vatNumber: '  ' });

      expect(stripe.customers.deleteTaxId).toHaveBeenCalledWith('cus_1', 'txi_old');
      expect(stripe.customers.createTaxId).not.toHaveBeenCalled();
    });

    it('maps a Stripe tax ID rejection to VAT_NUMBER_INVALID', async () => {
      stripe.customers.createTaxId.mockRejectedValue(
        new Stripe.errors.StripeInvalidRequestError({
          message: 'Invalid value for eu_vat.',
        } as any),
      );

      const err = await checkout({ country: 'BE', vatNumber: 'BE0123456789' }).catch((e) => e);
      expect(err.getResponse()).toEqual(expect.objectContaining({ code: 'VAT_NUMBER_INVALID' }));
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      // The customer is not left marked reverse charge without a VAT ID.
      expect(stripe.customers.update).not.toHaveBeenCalled();
    });
  });

  describe('exempt coops stay refused', () => {
    it.each([
      [{ plan: 'FREE' }, 'Free plan'],
      [{ billingMode: 'INVOICE' }, 'billed by invoice'],
    ])('refuses %p before VAT checks or Stripe calls', async (overrides, message) => {
      prisma.coop.findUnique.mockResolvedValue(coop(overrides));

      await expect(checkout({ country: 'NL', vatNumber: 'NL123456789B01' })).rejects.toThrow(
        message,
      );
      expect(vies.check).not.toHaveBeenCalled();
      expectNoStripeWrites();
    });
  });
});

describe('BillingService checkout webhook billing-country check (#351)', () => {
  const prisma = {
    subscription: { update: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
    coop: { update: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
  const stripe = {
    subscriptions: {
      retrieve: jest.fn().mockResolvedValue({ items: { data: [{ price: { id: 'price_1' } }] } }),
    },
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
    prisma.coop.findUnique.mockResolvedValue({ plan: 'ESSENTIALS', billingMode: 'STRIPE' });
    prisma.subscription.findUnique.mockResolvedValue(null);
  });

  const session = (country: string) =>
    ({
      metadata: { coopId: 'coop_1', taxCountry: 'NL', vatTreatment: 'REVERSE_CHARGE' },
      subscription: 'sub_1',
      customer_details: { address: { country } },
    }) as any;

  it('flags a Checkout billing country that differs from the country VAT was decided for', async () => {
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.handleCheckoutCompleted(session('US'));

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('NL'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('US'));
  });

  it('stays quiet when the countries match', async () => {
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await service.handleCheckoutCompleted(session('NL'));

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('billing prefill helpers (#351)', () => {
  it('builds a Stripe address from the coop address JSON in the billing country', () => {
    expect(
      customerAddressFrom(
        {
          street: ' Markt ',
          number: '3',
          postalCode: '2000',
          city: 'Antwerpen',
          country: 'Belgium',
        },
        'BE',
      ),
    ).toEqual({ country: 'BE', line1: 'Markt 3', postal_code: '2000', city: 'Antwerpen' });
    expect(customerAddressFrom(null, 'NL')).toEqual({ country: 'NL' });
    expect(customerAddressFrom('not an object', 'NL')).toEqual({ country: 'NL' });
    expect(customerAddressFrom({ street: 42, city: '' }, 'DE')).toEqual({ country: 'DE' });
  });

  it('prefills the coop VAT number, normalised when it can be', () => {
    expect(prefillVatNumber('0123.456.789', 'BE')).toBe('BE0123456789');
    expect(prefillVatNumber('something odd', 'BE')).toBe('something odd');
    expect(prefillVatNumber(null, 'BE')).toBeNull();
    expect(prefillVatNumber('   ', 'BE')).toBeNull();
  });
});
