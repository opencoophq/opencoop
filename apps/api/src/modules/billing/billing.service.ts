import {
  Injectable,
  Inject,
  Optional,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import Stripe from 'stripe';
import type { BillingPeriod, SubscriptionStatus } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { computeIsReadOnly } from '../auth/compute-readonly';
import { nextLapsedAt } from './signup-grace';
import { checkoutTrialEnd, hasLiveStripeSubscription } from './billing-status';
import { STRIPE_CLIENT } from './stripe.provider';
import { AppUrlService } from '../../common/urls/app-url.service';
import {
  SUPPLIER_VAT_COUNTRY,
  decideVatTreatment,
  isEuCountry,
  isReverseChargeApproved,
  normalizeCountryCode,
  normalizeVatNumber,
  type VatTreatment,
} from '@opencoop/shared';
import { ViesService } from './vies.service';
import { REVERSE_CHARGE_CUSTOM_FIELD, REVERSE_CHARGE_FOOTER } from './reverse-charge';
import { EmailService } from '../email/email.service';
import { AuditService } from '../audit/audit.service';
import { DEMO_COOP_SLUG } from './plan-entitlements';
import { HostResolverService } from '../hosts/host-resolver.service';

/** Billing country and VAT number the admin confirmed before checkout (#351). */
export interface CheckoutBillingDetails {
  country?: string;
  vatNumber?: string;
}

function vatInvalid() {
  return new BadRequestException({
    code: 'VAT_NUMBER_INVALID',
    message: 'The VAT number is not valid for the selected country.',
  });
}

/**
 * Stripe customer address from the coop's address JSON
 * ({ street, number, postalCode, city }). The country is always the billing
 * country: coopAddress.country is free text. Checkout asks for the rest.
 */
export function customerAddressFrom(
  coopAddress: unknown,
  country: string,
): { country: string; line1?: string; postal_code?: string; city?: string } {
  const a = (coopAddress && typeof coopAddress === 'object' ? coopAddress : {}) as Record<
    string,
    unknown
  >;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const line1 = [text(a.street), text(a.number)].filter(Boolean).join(' ') || undefined;
  return {
    country,
    ...(line1 ? { line1 } : {}),
    ...(text(a.postalCode) ? { postal_code: text(a.postalCode) } : {}),
    ...(text(a.city) ? { city: text(a.city) } : {}),
  };
}

/** VAT number to prefill on the billing page: the coop's, normalised when it can be. */
export function prefillVatNumber(vatNumber: string | null | undefined, country: string) {
  const raw = vatNumber?.trim();
  if (!raw) return null;
  return normalizeVatNumber(country, raw) ?? raw;
}

/** Which checkout webhook is being handled. */
export type CheckoutOutcome = 'completed' | 'async_succeeded' | 'async_failed';

const SECOND_CHECKOUT_MESSAGE =
  'This cooperative already has a subscription. Use the billing portal to change it.';

/** Stripe subscription statuses that no longer bill anyone. */
const ENDED_STRIPE_STATUSES = new Set(['canceled', 'incomplete_expired']);

/** The id of an expandable Stripe reference (`cus_...` string or expanded object). */
function stripeIdOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === 'string' ? ref : ref.id;
}

/**
 * Our status after a checkout webhook. Stripe's subscription status, read
 * fresh, is the only source of truth; `handleSubscriptionUpdated` reads the
 * same. The checkout's `payment_status` is not used. One exception: a failed
 * delayed payment (e.g. SEPA) never stays ACTIVE.
 */
export function checkoutStatus(outcome: CheckoutOutcome, mappedStripeStatus: string): string {
  if (outcome === 'async_failed' && mappedStripeStatus === 'ACTIVE') return 'PAST_DUE';
  return mappedStripeStatus;
}

/** Stripe price ID for a plan and period, read from the environment at call time. */
function priceIdFor(key: string): string | undefined {
  const envByKey: Record<string, string> = {
    ESSENTIALS_MONTHLY: 'STRIPE_ESSENTIALS_MONTHLY_PRICE_ID',
    ESSENTIALS_YEARLY: 'STRIPE_ESSENTIALS_YEARLY_PRICE_ID',
    PROFESSIONAL_MONTHLY: 'STRIPE_PROFESSIONAL_MONTHLY_PRICE_ID',
    PROFESSIONAL_YEARLY: 'STRIPE_PROFESSIONAL_YEARLY_PRICE_ID',
  };
  const envName = envByKey[key];
  return envName ? process.env[envName] || undefined : undefined;
}

type PaidPlan = 'ESSENTIALS' | 'PROFESSIONAL';

/** A plan named in checkout metadata, or null when it is not a paid plan we sell. */
function paidPlanFrom(value: string | null | undefined): PaidPlan | null {
  return value === 'ESSENTIALS' || value === 'PROFESSIONAL' ? value : null;
}

/**
 * The plan whose configured Stripe price ID equals `priceId`, or null when no
 * configured price matches. Unknown prices change nothing.
 */
export function planForPriceId(priceId: string | null | undefined): PaidPlan | null {
  if (!priceId) return null;
  const candidates: Array<[string, PaidPlan]> = [
    ['ESSENTIALS_MONTHLY', 'ESSENTIALS'],
    ['ESSENTIALS_YEARLY', 'ESSENTIALS'],
    ['PROFESSIONAL_MONTHLY', 'PROFESSIONAL'],
    ['PROFESSIONAL_YEARLY', 'PROFESSIONAL'],
  ];
  for (const [key, plan] of candidates) {
    if (priceIdFor(key) === priceId) return plan;
  }
  return null;
}

/** Extract subscription ID from an invoice's parent (Stripe clover API). */
function getSubscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const subDetails = invoice.parent?.subscription_details;
  if (!subDetails) return null;
  const sub = subDetails.subscription;
  if (typeof sub === 'string') return sub;
  if (sub && typeof sub === 'object' && 'id' in sub) return sub.id;
  return null;
}

/**
 * Map a Stripe subscription status onto our enum.
 *
 * Stripe `trialing` maps to ACTIVE: the customer has a card on file and the
 * subscription is in good standing, the first charge falls at Stripe's
 * `trial_end` (#352). Our TRIALING status only means the checkout placeholder
 * row that `createCheckoutSession` writes before anything is paid.
 *
 * Unknown values fail closed (UNPAID) so a new or paused status cannot be
 * stored as ACTIVE and keep a lapsed coop writable.
 */
export function mapStripeSubscriptionStatus(status: string): string {
  switch (status) {
    case 'active':
      return 'ACTIVE';
    case 'past_due':
    case 'paused':
      return 'PAST_DUE';
    case 'canceled':
      return 'CANCELED';
    case 'unpaid':
      return 'UNPAID';
    case 'incomplete':
      return 'INCOMPLETE';
    case 'incomplete_expired':
      // Ended in Stripe: the first payment never succeeded. CANCELED, so the
      // coop can start a new checkout (INCOMPLETE would block it for good).
      return 'CANCELED';
    case 'trialing':
      return 'ACTIVE';
    default:
      return 'UNPAID';
  }
}

/** Get current period timestamps from subscription items (clover API). */
function getItemPeriod(sub: Stripe.Subscription): { start: Date | null; end: Date | null } {
  const item = sub.items?.data?.[0];
  if (!item) return { start: null, end: null };
  return {
    start: item.current_period_start ? new Date(item.current_period_start * 1000) : null,
    end: item.current_period_end ? new Date(item.current_period_end * 1000) : null,
  };
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private prisma: PrismaService,
    @Inject(STRIPE_CLIENT) @Optional() private stripe: Stripe | null,
    private readonly urls: AppUrlService,
    private readonly vies: ViesService,
    private readonly emailService: EmailService,
    private readonly audit: AuditService,
    private readonly hostResolver: HostResolverService,
  ) {}

  private requireStripe(): Stripe {
    if (!this.stripe) {
      throw new ServiceUnavailableException('Stripe is not configured');
    }
    return this.stripe;
  }

  async createCheckoutSession(
    coopId: string,
    plan: 'ESSENTIALS' | 'PROFESSIONAL',
    billingPeriod: 'MONTHLY' | 'YEARLY',
    details: CheckoutBillingDetails = {},
  ): Promise<{ url: string }> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');
    // Invoiced customers (e.g. a REScoop quote) pay outside Stripe; a checkout
    // would bill them twice.
    if (coop.billingMode === 'INVOICE') {
      throw new BadRequestException('This cooperative is billed by invoice, not through Stripe');
    }
    // Legacy FREE coops (Bronsgroen, Billberge, demo) move to a paid plan only
    // through a system admin, never by a self-service checkout that could later
    // lapse and lock them.
    if (coop.plan === 'FREE') {
      throw new BadRequestException(
        'This cooperative is on the Free plan. Contact OpenCoop to change plans.',
      );
    }
    // A second checkout would start a second subscription and bill the coop
    // twice. Plan and payment changes go through the billing portal (#355).
    if (hasLiveStripeSubscription(coop.subscription)) {
      throw new ConflictException(SECOND_CHECKOUT_MESSAGE);
    }

    const priceKey = `${plan}_${billingPeriod}`;
    const priceId = priceIdFor(priceKey);
    if (!priceId) {
      throw new BadRequestException(`Price not configured for ${priceKey}`);
    }

    // Prices are VAT-exclusive. Without the 21% BTW rate the checkout would
    // charge the net amount, so refuse before any Stripe call.
    const taxRateId = process.env.STRIPE_TAX_RATE_ID?.trim();
    if (!taxRateId) {
      throw new BadRequestException('VAT tax rate not configured (STRIPE_TAX_RATE_ID)');
    }

    // The tax rate is fixed when the session is created, so country and VAT
    // number are decided here, before Checkout opens (#351).
    const vat = await this.resolveVat(coop.id, details, coop);
    let checkoutTaxRateId = taxRateId;
    if (vat.treatment.kind === 'REVERSE_CHARGE') {
      const reverseChargeRateId = process.env.STRIPE_REVERSE_CHARGE_TAX_RATE_ID?.trim();
      if (!reverseChargeRateId) {
        throw new BadRequestException(
          'Reverse-charge tax rate not configured (STRIPE_REVERSE_CHARGE_TAX_RATE_ID)',
        );
      }
      checkoutTaxRateId = reverseChargeRateId;
    }
    const reverseCharge = vat.treatment.kind === 'REVERSE_CHARGE';

    // Prefill the customer so Checkout does not start blank, and set the
    // reverse-charge note that Stripe prints on every invoice of this customer.
    const customerFields = {
      name: coop.name,
      address: customerAddressFrom(coop.coopAddress, vat.country),
      tax_exempt: (reverseCharge ? 'reverse' : 'none') as 'reverse' | 'none',
      invoice_settings: reverseCharge
        ? { custom_fields: [{ ...REVERSE_CHARGE_CUSTOM_FIELD }], footer: REVERSE_CHARGE_FOOTER }
        : { custom_fields: '' as const, footer: '' },
    };

    let stripeCustomerId: string;
    if (coop.subscription?.stripeCustomerId) {
      stripeCustomerId = coop.subscription.stripeCustomerId;
      await this.refuseSecondSubscription(stripeCustomerId);
      // VAT ID first: if Stripe rejects it, the customer is not left marked
      // reverse charge without a VAT number.
      await this.syncCustomerVatId(stripeCustomerId, vat.vatNumber);
      await this.requireStripe().customers.update(stripeCustomerId, customerFields);
    } else {
      const customer = await this.requireStripe().customers.create({
        ...customerFields,
        metadata: { coopId: coop.id },
      });
      stripeCustomerId = customer.id;
      await this.syncCustomerVatId(stripeCustomerId, vat.vatNumber);

      await this.prisma.subscription.upsert({
        where: { coopId },
        create: {
          coopId,
          stripeCustomerId,
          status: 'TRIALING',
          billingPeriod,
        },
        update: {
          stripeCustomerId,
        },
      });
    }

    const frontendUrl = this.urls.forCoop({ id: coopId });
    const metadata = {
      coopId,
      plan,
      billingPeriod,
      taxCountry: vat.country,
      vatTreatment: vat.treatment.kind,
    };
    // Paying during the trial keeps the remaining trial days (#352).
    const trialEnd = checkoutTrialEnd(coop.trialEndsAt ?? null, new Date());

    const session = await this.requireStripe().checkout.sessions.create({
      customer: stripeCustomerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1, tax_rates: [checkoutTaxRateId] }],
      success_url: `${frontendUrl}/dashboard/admin/billing?success=true`,
      cancel_url: `${frontendUrl}/dashboard/admin/billing?canceled=true`,
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true },
      customer_update: { name: 'auto', address: 'auto' },
      metadata,
      subscription_data: {
        metadata,
        default_tax_rates: [checkoutTaxRateId],
        ...(trialEnd !== undefined ? { trial_end: trialEnd } : {}),
      },
    });

    if (!session.url) {
      throw new BadRequestException('Failed to create checkout session');
    }

    return { url: session.url };
  }

  /**
   * Country, normalised VAT number and VAT treatment for a checkout. Refuses a
   * country outside the EU (no design for it yet) and a VAT number that is
   * malformed or that VIES rejects. A Belgian number is not sent to VIES: it
   * does not change the rate, and a coop without VAT registration still needs
   * its enterprise number on the invoice.
   *
   * VIES proves only that a number exists, not that it belongs to this coop
   * (#366). A VIES-valid EU number gets reverse charge only after a system
   * admin approved that exact number for this coop. Until then the checkout
   * charges 21% and records the number as a request for approval.
   */
  private async resolveVat(
    coopId: string,
    details: CheckoutBillingDetails,
    coop: {
      country?: string | null;
      reverseChargeRequestedVat?: string | null;
      reverseChargeApprovedVat?: string | null;
      reverseChargeApprovedAt?: Date | null;
    },
  ): Promise<{ country: string; vatNumber: string | null; treatment: VatTreatment }> {
    const country =
      normalizeCountryCode(details.country) ?? normalizeCountryCode(coop.country) ?? 'BE';

    if (!isEuCountry(country)) {
      this.logger.warn(
        `Checkout refused for coop ${coopId}: billing country ${country} is outside the EU`,
      );
      throw new UnprocessableEntityException({
        code: 'BILLING_COUNTRY_NOT_SUPPORTED',
        message: 'Subscriptions for customers outside the EU are not available yet.',
      });
    }

    const raw = typeof details.vatNumber === 'string' ? details.vatNumber.trim() : '';
    if (!raw) {
      return { country, vatNumber: null, treatment: decideVatTreatment(country, false) };
    }

    const vatNumber = normalizeVatNumber(country, raw);
    if (!vatNumber) throw vatInvalid();

    if (country === SUPPLIER_VAT_COUNTRY) {
      return { country, vatNumber, treatment: decideVatTreatment(country, false) };
    }

    const result = await this.vies.check(vatNumber);
    if (result === 'INVALID') throw vatInvalid();
    if (result === 'UNAVAILABLE') {
      throw new ServiceUnavailableException({
        code: 'VAT_CHECK_UNAVAILABLE',
        message: 'The EU VAT number check (VIES) is not available. Try again later.',
      });
    }
    const approved =
      !!coop.reverseChargeApprovedAt &&
      isReverseChargeApproved(coop.reverseChargeApprovedVat ?? null, vatNumber);
    const treatment = decideVatTreatment(country, true, approved);
    if (treatment.kind === 'EU_PENDING_APPROVAL' && coop.reverseChargeRequestedVat !== vatNumber) {
      // The same number again keeps the first request time. The request is a
      // note for the system admin; failing to store it must not block a 21% checkout.
      try {
        await this.prisma.coop.update({
          where: { id: coopId },
          data: { reverseChargeRequestedVat: vatNumber, reverseChargeRequestedAt: new Date() },
        });
        this.logger.log(`Coop ${coopId} requested reverse-charge approval for ${vatNumber}`);
      } catch (error) {
        this.logger.warn(
          `Coop ${coopId}: reverse-charge request for ${vatNumber} not stored: ${
            error instanceof Error ? error.name : typeof error
          }`,
        );
      }
    }
    return { country, vatNumber, treatment };
  }

  /**
   * Makes `vatNumber` the customer's only EU VAT ID, so it prints on the
   * invoice. Null removes the EU VAT IDs: a customer who cleared the number
   * pays Belgian VAT and must not show an old number.
   */
  private async syncCustomerVatId(customerId: string, vatNumber: string | null) {
    const stripe = this.requireStripe();
    const existing = await stripe.customers.listTaxIds(customerId, { limit: 100 });
    const euVatIds = existing.data.filter((t) => t.type === 'eu_vat');
    for (const taxId of euVatIds) {
      if (taxId.value !== vatNumber) await stripe.customers.deleteTaxId(customerId, taxId.id);
    }
    if (vatNumber && !euVatIds.some((t) => t.value === vatNumber)) {
      try {
        await stripe.customers.createTaxId(customerId, { type: 'eu_vat', value: vatNumber });
      } catch (err) {
        if (err instanceof Stripe.errors.StripeInvalidRequestError) throw vatInvalid();
        throw err;
      }
    }
  }

  /**
   * Our row can lag behind Stripe: a checkout paid before its webhook arrived
   * leaves only the TRIALING placeholder. Ask Stripe itself, and expire every
   * open checkout, so at most one checkout for this customer can be paid.
   */
  private async refuseSecondSubscription(customer: string): Promise<void> {
    const stripe = this.requireStripe();
    const subscriptions = await stripe.subscriptions.list({ customer, status: 'all', limit: 10 });
    if (subscriptions.data.some((sub) => !ENDED_STRIPE_STATUSES.has(sub.status))) {
      throw new ConflictException(SECOND_CHECKOUT_MESSAGE);
    }
    const openSessions = await stripe.checkout.sessions.list({
      customer,
      status: 'open',
      limit: 10,
    });
    for (const session of openSessions.data) {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch {
        // Most likely paid a moment ago: a new checkout would be a second subscription.
        throw new ConflictException(SECOND_CHECKOUT_MESSAGE);
      }
    }
  }

  async createPortalSession(coopId: string): Promise<{ url: string }> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { coopId },
    });
    if (!subscription) {
      throw new NotFoundException('No subscription found for this cooperative');
    }

    const frontendUrl = this.urls.forCoop({ id: coopId });

    const session = await this.requireStripe().billingPortal.sessions.create({
      customer: subscription.stripeCustomerId,
      return_url: `${frontendUrl}/dashboard/admin/billing`,
    });

    return { url: session.url };
  }

  /**
   * Where a coop admin completes a payment that needs confirmation (3-D Secure).
   * Stripe's hosted invoice page can confirm it; the newest open invoice of the
   * stored subscription wins, then the newest open invoice of the customer.
   * Without one, the billing portal, where the admin can update the payment method.
   */
  async createPaymentConfirmationLink(
    coopId: string,
  ): Promise<{ url: string; kind: 'invoice' | 'portal' }> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { plan: true, billingMode: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');
    if (coop.billingMode === 'INVOICE') {
      throw new BadRequestException('This cooperative is billed by invoice, not through Stripe');
    }
    if (coop.plan === 'FREE') {
      throw new BadRequestException(
        'This cooperative is on the Free plan. Contact OpenCoop to change plans.',
      );
    }
    const subscription = await this.prisma.subscription.findUnique({ where: { coopId } });
    if (!subscription) {
      throw new NotFoundException('No subscription found for this cooperative');
    }

    const invoices = await this.requireStripe().invoices.list({
      customer: subscription.stripeCustomerId,
      status: 'open',
      limit: 10,
    });
    const payable = invoices.data
      .filter((invoice) => !!invoice.hosted_invoice_url)
      .sort((a, b) => b.created - a.created);
    const chosen =
      payable.find(
        (invoice) =>
          !!subscription.stripeSubscriptionId &&
          getSubscriptionIdFromInvoice(invoice) === subscription.stripeSubscriptionId,
      ) ?? payable[0];
    if (chosen?.hosted_invoice_url) {
      return { url: chosen.hosted_invoice_url, kind: 'invoice' };
    }

    const portal = await this.createPortalSession(coopId);
    return { url: portal.url, kind: 'portal' };
  }

  /**
   * Move a paying Essentials coop to Professional in the same billing period
   * (#356). Stripe prorates and invoices the difference at once. The coop plan
   * is not written here: `handleSubscriptionUpdated` follows the new price.
   */
  async upgradeToProfessional(coopId: string): Promise<{ status: 'requested' }> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');
    if (coop.billingMode === 'INVOICE') {
      throw new BadRequestException('This cooperative is billed by invoice, not through Stripe');
    }
    if (coop.plan === 'FREE') {
      throw new BadRequestException(
        'This cooperative is on the Free plan. Contact OpenCoop to change plans.',
      );
    }
    if (coop.plan === 'PROFESSIONAL') {
      throw new BadRequestException('This cooperative is already on Professional');
    }
    const subscriptionId = coop.subscription?.stripeSubscriptionId;
    if (!subscriptionId || coop.subscription?.status !== 'ACTIVE') {
      throw new BadRequestException(
        'No active subscription to upgrade. Start a subscription or fix the payment first.',
      );
    }

    const stripe = this.requireStripe();
    const stripeSub = await stripe.subscriptions.retrieve(subscriptionId);
    const item = stripeSub.items?.data?.[0];
    if (!item) {
      throw new BadRequestException('The subscription has no price. Contact OpenCoop.');
    }
    const currentPriceId = item.price?.id;
    const essentialsMonthly = priceIdFor('ESSENTIALS_MONTHLY');
    const essentialsYearly = priceIdFor('ESSENTIALS_YEARLY');
    let targetKey: 'PROFESSIONAL_MONTHLY' | 'PROFESSIONAL_YEARLY';
    if (currentPriceId && currentPriceId === essentialsMonthly) {
      targetKey = 'PROFESSIONAL_MONTHLY';
    } else if (currentPriceId && currentPriceId === essentialsYearly) {
      targetKey = 'PROFESSIONAL_YEARLY';
    } else {
      throw new BadRequestException(
        'The current subscription price is not an Essentials price. Contact OpenCoop.',
      );
    }
    const targetPriceId = priceIdFor(targetKey);
    if (!targetPriceId) {
      throw new BadRequestException(`Price not configured for ${targetKey}`);
    }

    try {
      await stripe.subscriptions.update(subscriptionId, {
        items: [{ id: item.id, price: targetPriceId }],
        proration_behavior: 'always_invoice',
        // Without this Stripe swaps the price even when the prorated invoice
        // fails, and the webhook would grant Professional unpaid.
        payment_behavior: 'error_if_incomplete',
        metadata: { ...(stripeSub.metadata ?? {}), plan: 'PROFESSIONAL' },
      });
    } catch (error) {
      if ((error as { type?: string } | null)?.type === 'StripeCardError') {
        throw new BadRequestException(
          'The payment for the upgrade failed. Update your payment method in the billing portal and try again.',
        );
      }
      throw error;
    }

    return { status: 'requested' };
  }

  async getBillingInfo(coopId: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');

    const country = normalizeCountryCode(coop.country) ?? SUPPLIER_VAT_COUNTRY;
    return {
      plan: coop.plan,
      billingMode: coop.billingMode,
      billingDetails: {
        country,
        vatNumber: prefillVatNumber(coop.vatNumber, country),
        reverseChargeApprovedVat: coop.reverseChargeApprovedAt
          ? coop.reverseChargeApprovedVat
          : null,
      },
      trialEndsAt: coop.trialEndsAt?.toISOString() ?? undefined,
      isReadOnly: computeIsReadOnly(coop),
      subscription: coop.subscription
        ? {
            id: coop.subscription.id,
            coopId: coop.subscription.coopId,
            status: coop.subscription.status,
            billingPeriod: coop.subscription.billingPeriod,
            currentPeriodStart: coop.subscription.currentPeriodStart?.toISOString(),
            currentPeriodEnd: coop.subscription.currentPeriodEnd?.toISOString(),
            cancelAtPeriodEnd: coop.subscription.cancelAtPeriodEnd,
            canceledAt: coop.subscription.canceledAt?.toISOString(),
          }
        : undefined,
    };
  }

  async isReadOnly(coopId: string): Promise<boolean> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) return false;
    return computeIsReadOnly(coop);
  }

  // ============================================================================
  // WEBHOOK HANDLERS
  // ============================================================================

  /**
   * `checkout.session.completed` and the two async payment results.
   * The status follows Stripe's fresh subscription, never the payload alone.
   * The coop plan changes only when the result is ACTIVE.
   */
  async handleCheckoutCompleted(
    session: Stripe.Checkout.Session,
    outcome: CheckoutOutcome = 'completed',
  ) {
    const coopId = session.metadata?.coopId;
    if (!coopId) return;

    const subscriptionId = stripeIdOf(session.subscription);
    if (!subscriptionId) return;

    // VAT was decided from the country confirmed before checkout. Checkout
    // lets the customer type another billing address; flag that for review.
    const taxCountry = session.metadata?.taxCountry;
    const billedCountry = session.customer_details?.address?.country;
    if (taxCountry && billedCountry && taxCountry !== billedCountry) {
      this.logger.warn(
        `Coop ${coopId}: VAT decided for ${taxCountry} (${session.metadata?.vatTreatment}), ` +
          `but the Checkout billing address is in ${billedCountry}. Check the invoice VAT.`,
      );
    }

    // A coop deleted since checkout: an upsert would fail on the foreign key and
    // Stripe would retry for 3 days. Nothing to record.
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { plan: true, billingMode: true },
    });
    if (!coop) return;

    const existing = await this.prisma.subscription.findUnique({ where: { coopId } });
    // Two checkouts paid before the first webhook would leave two live Stripe
    // subscriptions (#363). Never overwrite the live one: alert instead, so a
    // human refunds and cancels the duplicate.
    if (
      existing?.stripeSubscriptionId &&
      existing.stripeSubscriptionId !== subscriptionId &&
      existing.status !== 'CANCELED'
    ) {
      const message = `Duplicate Stripe subscription for coop ${coopId}: stored ${existing.stripeSubscriptionId}, checkout ${subscriptionId}. Not overwritten.`;
      this.logger.error(message);
      Sentry.captureMessage(message, 'error');
      return;
    }

    const stripe = this.requireStripe();
    const stripeSub = await stripe.subscriptions.retrieve(subscriptionId);
    const stripeCustomerId = stripeIdOf(session.customer) ?? stripeIdOf(stripeSub.customer);
    if (!existing && !stripeCustomerId) return;

    const status = checkoutStatus(outcome, mapStripeSubscriptionStatus(stripeSub.status));
    const now = new Date();
    const period = getItemPeriod(stripeSub);
    const metaPeriod = session.metadata?.billingPeriod;
    const billingPeriod: BillingPeriod | undefined =
      metaPeriod === 'MONTHLY' || metaPeriod === 'YEARLY' ? metaPeriod : undefined;
    const fields = {
      stripeSubscriptionId: subscriptionId,
      status: status as SubscriptionStatus,
      lapsedAt: nextLapsedAt(status, existing?.lapsedAt ?? null, now),
      stripePriceId: stripeSub.items.data[0]?.price.id,
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      // A re-subscribe must not keep the flags of the previous subscription.
      cancelAtPeriodEnd: stripeSub.cancel_at_period_end ?? false,
      canceledAt: stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000) : null,
      ...(billingPeriod ? { billingPeriod } : {}),
    };

    // The plan the customer paid for. A trial coop is on ESSENTIALS; without
    // this a coop that buys Professional would stay limited. Never for a FREE
    // or invoiced coop: a checkout opened before checkout was refused for them
    // must not turn Bronsgroen, Billberge or demo into a paying, lockable coop.
    const syncPlan = status === 'ACTIVE' && coop.plan !== 'FREE' && coop.billingMode !== 'INVOICE';
    const plan = syncPlan ? paidPlanFrom(session.metadata?.plan) : null;

    await this.prisma.$transaction([
      // Upsert: a missing placeholder row must not throw and leave Stripe retrying.
      this.prisma.subscription.upsert({
        where: { coopId },
        // `existing` is null only when a customer id was found above.
        create: { coopId, stripeCustomerId: stripeCustomerId as string, ...fields },
        update: fields,
      }),
      ...(plan ? [this.prisma.coop.update({ where: { id: coopId }, data: { plan } })] : []),
    ]);
    await this.dropHostCache(coopId);
  }

  async handleInvoicePaid(invoice: Stripe.Invoice) {
    await this.syncFromInvoice(invoice, 'paid');
  }

  async handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
    await this.syncFromInvoice(invoice, 'failed');
  }

  /**
   * Invoice events carry no subscription status, and they can arrive after
   * `customer.subscription.deleted`. Read the subscription fresh from Stripe,
   * as `handleSubscriptionUpdated` does: a late `invoice.paid` on a canceled
   * subscription stays CANCELED, and a late `invoice.payment_failed` cannot
   * turn a canceled row back into PAST_DUE. A failed invoice on a subscription
   * Stripe still calls active is PAST_DUE, as after a failed async checkout,
   * but only while that invoice is still unpaid and still the subscription's
   * latest one: a late failure after the customer paid must not undo recovery.
   */
  private async syncFromInvoice(invoice: Stripe.Invoice, kind: 'paid' | 'failed') {
    const subscriptionId = getSubscriptionIdFromInvoice(invoice);
    if (!subscriptionId) return;

    const existing = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscriptionId },
    });
    if (!existing) return;

    const stripeSub = await this.requireStripe().subscriptions.retrieve(subscriptionId);
    const mapped = mapStripeSubscriptionStatus(stripeSub.status);
    const status =
      kind === 'failed' &&
      mapped === 'ACTIVE' &&
      (await this.invoiceStillFailing(invoice, stripeSub))
        ? 'PAST_DUE'
        : mapped;
    const period = getItemPeriod(stripeSub);
    const now = new Date();

    await this.prisma.subscription.update({
      where: { id: existing.id },
      data: {
        status: status as SubscriptionStatus,
        lapsedAt: nextLapsedAt(status, existing.lapsedAt, now),
        cancelAtPeriodEnd: stripeSub.cancel_at_period_end,
        canceledAt: stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000) : null,
        currentPeriodStart: period.start,
        currentPeriodEnd: period.end,
      },
    });
    await this.dropHostCache(existing.coopId);
  }

  /**
   * Whether a failed invoice still holds the subscription back, read fresh
   * from Stripe: the event payload is a snapshot and is stale when delivered
   * late. An older invoice, or one since paid or voided, does not. A failed
   * invoice read throws, so Stripe retries the webhook instead of a guess.
   */
  private async invoiceStillFailing(
    invoice: Stripe.Invoice,
    stripeSub: Stripe.Subscription,
  ): Promise<boolean> {
    if (!invoice.id || stripeIdOf(stripeSub.latest_invoice) !== invoice.id) return false;
    const fresh = await this.requireStripe().invoices.retrieve(invoice.id);
    return fresh.status !== 'paid' && fresh.status !== 'void';
  }

  async handleSubscriptionUpdated(event: Stripe.Subscription) {
    const existing = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: event.id },
    });
    if (!existing) return;

    // Stripe does not deliver events in order. Read the subscription as it is
    // now, so an older event that arrives late cannot overwrite a newer state.
    const subscription = await this.requireStripe().subscriptions.retrieve(event.id);

    const period = getItemPeriod(subscription);
    const status = mapStripeSubscriptionStatus(subscription.status);
    const now = new Date();

    const priceId = subscription.items.data[0]?.price.id;
    // Portal up/downgrades change the price; follow it onto the coop plan.
    // Never for a FREE or invoiced coop: only a completed checkout moves a FREE
    // coop to a paid plan, so a renewal webhook on an old subscription row
    // cannot turn Bronsgroen or Billberge into a paying (and lockable) coop.
    const coop = await this.prisma.coop.findUnique({
      where: { id: existing.coopId },
      select: { plan: true, billingMode: true },
    });
    const syncPlan = coop && coop.plan !== 'FREE' && coop.billingMode !== 'INVOICE';
    const plan = syncPlan ? planForPriceId(priceId) : null;

    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { id: existing.id },
        data: {
          status: status as any,
          lapsedAt: nextLapsedAt(status, existing.lapsedAt, now),
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
          canceledAt: subscription.canceled_at ? new Date(subscription.canceled_at * 1000) : null,
          currentPeriodStart: period.start,
          currentPeriodEnd: period.end,
          stripePriceId: priceId,
        },
      }),
      ...(plan
        ? [this.prisma.coop.update({ where: { id: existing.coopId }, data: { plan } })]
        : []),
    ]);
    await this.dropHostCache(existing.coopId);
  }

  /**
   * Stripe needs the customer to confirm a payment (3-D Secure, SCA). Email
   * every coop admin a link to confirm it. Never for FREE, invoiced or demo coops.
   */
  async handleInvoicePaymentActionRequired(invoice: Stripe.Invoice) {
    const subscriptionId = getSubscriptionIdFromInvoice(invoice);
    if (!subscriptionId) return;

    const subscription = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscriptionId },
      select: { coopId: true },
    });
    if (!subscription) return;

    const coop = await this.prisma.coop.findUnique({
      where: { id: subscription.coopId },
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        billingMode: true,
        active: true,
        customDomain: true,
        customDomainStatus: true,
        trialEndsAt: true,
        subscription: { select: { status: true, lapsedAt: true } },
      },
    });
    if (!coop) return;
    if (coop.plan === 'FREE' || coop.billingMode === 'INVOICE' || coop.slug === DEMO_COOP_SLUG) {
      return;
    }

    const admins = await this.prisma.coopAdmin.findMany({
      where: { coopId: coop.id },
      select: { user: { select: { email: true, preferredLanguage: true } } },
    });
    const baseUrl = this.urls.forCoop(coop, { trimTrailingSlash: true });

    for (const admin of admins) {
      const email = admin.user?.email;
      if (!email) continue;
      const language = admin.user.preferredLanguage || 'nl';
      try {
        await this.emailService.sendPaymentActionRequired(coop.id, email, {
          language,
          coopName: coop.name,
          // Without a hosted invoice page, the billing page opens the confirmation
          // flow (createPaymentConfirmationLink); the plain page cannot do 3-D Secure.
          actionUrl:
            invoice.hosted_invoice_url ||
            `${baseUrl}/${language}/dashboard/admin/billing?action=confirm-payment`,
        });
      } catch (error) {
        // One bad address must not stop the other admins, nor make Stripe retry
        // and email the admins who already got it.
        Sentry.captureException(error);
        this.logger.error(`Payment action email for coop ${coop.id} failed`);
      }
    }
  }

  async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
    const existing = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscription.id },
    });
    if (!existing) return;

    const now = new Date();
    await this.prisma.subscription.update({
      where: { id: existing.id },
      data: {
        status: 'CANCELED',
        canceledAt: now,
        lapsedAt: nextLapsedAt('CANCELED', existing.lapsedAt, now),
      },
    });
    await this.dropHostCache(existing.coopId);
  }

  /**
   * The host resolver serves a coop's custom domain and alias only while the
   * coop is Pro-entitled, and caches each host. Call this after a committed
   * billing write that can change the entitlement, so the change applies now,
   * not after the cache TTL. It never throws: the billing change stays
   * committed, and a throw would make Stripe retry the webhook. A failure only
   * delays the change by the TTL.
   *
   * A trial end and the end of the 14-day PAST_DUE grace have no event. After
   * either, a resolved host can live up to the 60 s positive TTL; a recovery
   * shows after at most the 15 s negative TTL.
   */
  private async dropHostCache(coopId: string): Promise<void> {
    try {
      await this.hostResolver.invalidateCoop(coopId);
    } catch (error: unknown) {
      this.logger.warn(
        `Host cache invalidation failed after billing change for coop ${coopId}: ${
          error instanceof Error ? error.name : typeof error
        }`,
      );
    }
  }

  // ============================================================================
  // SYSTEM ADMIN OVERRIDES
  // ============================================================================

  async adminUpdateBilling(
    coopId: string,
    data: {
      plan?: string;
      billingMode?: string;
      trialEndsAt?: string;
      extendTrialDays?: number;
    },
  ) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');

    const updateData: Record<string, unknown> = {};

    if (data.plan) {
      updateData.plan = data.plan;
    }

    // Written in the same update as `plan`, so a FREE coop moved to an invoiced
    // paid plan is never read-only or limited in between.
    if (data.billingMode) {
      updateData.billingMode = data.billingMode;
    }

    if (data.trialEndsAt) {
      updateData.trialEndsAt = new Date(data.trialEndsAt);
    } else if (data.extendTrialDays) {
      const base =
        coop.trialEndsAt && coop.trialEndsAt > new Date() ? coop.trialEndsAt : new Date();
      updateData.trialEndsAt = new Date(
        base.getTime() + data.extendTrialDays * 24 * 60 * 60 * 1000,
      );
    }

    // An override must never lock a writable coop by accident, e.g. Bronsgroen
    // set to PROFESSIONAL without billingMode INVOICE, or an invoiced coop
    // switched back to STRIPE without a subscription. Require INVOICE, an active
    // subscription, or a trial that is still running.
    const after = {
      plan: (updateData.plan as string | undefined) ?? coop.plan,
      billingMode: (updateData.billingMode as string | undefined) ?? coop.billingMode,
      trialEndsAt: (updateData.trialEndsAt as Date | undefined) ?? coop.trialEndsAt,
      subscription: coop.subscription,
    };
    if (!computeIsReadOnly(coop) && computeIsReadOnly(after)) {
      throw new BadRequestException(
        'This change would make the coop read-only now. Also send billingMode INVOICE, trialEndsAt or extendTrialDays.',
      );
    }

    const updated = await this.prisma.coop.update({
      where: { id: coopId },
      data: updateData,
      select: {
        id: true,
        plan: true,
        billingMode: true,
        trialEndsAt: true,
      },
    });

    // A new trial end gets its own T-7, T-1 and T+0 reminders (#353).
    const newTrialEnd = updateData.trialEndsAt as Date | undefined;
    if (newTrialEnd && newTrialEnd.getTime() !== coop.trialEndsAt?.getTime()) {
      await this.prisma.trialReminder.deleteMany({ where: { coopId } });
    }

    return updated;
  }

  /**
   * Approves reverse charge for one exact EU VAT number of this coop (#366).
   * VIES is not called here: the checkout still checks the number each time.
   */
  async approveReverseCharge(coopId: string, rawVatNumber: unknown, adminUserId: string) {
    if (typeof rawVatNumber !== 'string') {
      throw new BadRequestException('vatNumber must be a string');
    }
    const prefix = rawVatNumber.trim().toUpperCase().slice(0, 2);
    const country = prefix === 'EL' ? 'GR' : prefix;
    if (!isEuCountry(country)) {
      throw new BadRequestException('The VAT number must start with an EU country code');
    }
    if (country === SUPPLIER_VAT_COUNTRY) {
      throw new BadRequestException('A Belgian VAT number never gets reverse charge');
    }
    const vatNumber = normalizeVatNumber(country, rawVatNumber);
    if (!vatNumber) {
      throw new BadRequestException('The VAT number is not valid for its country');
    }

    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: REVERSE_CHARGE_APPROVAL_SELECT,
    });
    if (!coop) throw new NotFoundException('Cooperative not found');

    const updated = await this.writeApproval(
      coop,
      {
        reverseChargeApprovedVat: vatNumber,
        reverseChargeApprovedAt: new Date(),
        reverseChargeApprovedById: adminUserId,
      },
      adminUserId,
    );
    this.logger.log(
      `Admin ${adminUserId} approved reverse charge for coop ${coopId} with ${vatNumber}`,
    );
    return updated;
  }

  /**
   * Withdraws the approval. The coop's last request stays on record. The
   * approval is cleared first, so no new checkout gets 0%. Then every open
   * reverse-charge Checkout session of the coop's Stripe customer is expired.
   * A failed expire is logged and does not undo the revoke.
   */
  async revokeReverseCharge(coopId: string, adminUserId: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: {
        ...REVERSE_CHARGE_APPROVAL_SELECT,
        subscription: { select: { stripeCustomerId: true } },
      },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');

    const updated = await this.writeApproval(
      coop,
      {
        reverseChargeApprovedVat: null,
        reverseChargeApprovedAt: null,
        reverseChargeApprovedById: null,
      },
      adminUserId,
    );
    this.logger.log(`Admin ${adminUserId} revoked reverse charge for coop ${coopId}`);
    await this.expireReverseChargeCheckouts(coopId, coop.subscription?.stripeCustomerId);
    return updated;
  }

  /**
   * Stores the approval fields and the audit row in one transaction (#372).
   * Unchanged fields stay out of the audit row; no change writes no row.
   */
  private async writeApproval(
    before: ReverseChargeApprovalFields,
    data: Required<Omit<ReverseChargeApprovalFields, 'id'>>,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.coop.update({
        where: { id: before.id },
        data,
        select: REVERSE_CHARGE_APPROVAL_SELECT,
      });
      const changes = REVERSE_CHARGE_APPROVAL_FIELDS.map((field) => ({
        field,
        oldValue: before[field] ?? null,
        newValue: updated[field] ?? null,
      })).filter((c) => !sameValue(c.oldValue, c.newValue));
      await this.audit.log(
        {
          coopId: before.id,
          entity: 'Coop',
          entityId: before.id,
          action: 'UPDATE',
          actorId,
          changes,
        },
        tx,
      );
      return updated;
    });
  }

  /** Expires the open 0% Checkout sessions of a customer. Other sessions stay open. */
  private async expireReverseChargeCheckouts(
    coopId: string,
    customer: string | null | undefined,
  ): Promise<void> {
    if (!this.stripe || !customer) return;
    let sessions: Stripe.Checkout.Session[];
    try {
      const list = await this.stripe.checkout.sessions.list({
        customer,
        status: 'open',
        limit: 100,
      });
      sessions = list.data;
    } catch (err) {
      this.logger.warn(
        `Coop ${coopId}: could not list open Checkout sessions after the reverse-charge revoke: ${
          (err as Error).message
        }`,
      );
      return;
    }
    for (const session of sessions) {
      if (session.metadata?.vatTreatment !== 'REVERSE_CHARGE') continue;
      try {
        await this.stripe.checkout.sessions.expire(session.id);
        this.logger.log(`Coop ${coopId}: expired reverse-charge Checkout session ${session.id}`);
      } catch (err) {
        this.logger.warn(
          `Coop ${coopId}: could not expire reverse-charge Checkout session ${session.id}: ${
            (err as Error).message
          }`,
        );
      }
    }
  }
}

const REVERSE_CHARGE_APPROVAL_FIELDS = [
  'reverseChargeApprovedVat',
  'reverseChargeApprovedAt',
  'reverseChargeApprovedById',
] as const;

type ReverseChargeApprovalFields = { id: string; reverseChargeApprovedAt?: Date | null } & {
  [K in Exclude<(typeof REVERSE_CHARGE_APPROVAL_FIELDS)[number], 'reverseChargeApprovedAt'>]?:
    | string
    | null;
};

function sameValue(a: string | Date | null, b: string | Date | null): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

const REVERSE_CHARGE_APPROVAL_SELECT = {
  id: true,
  reverseChargeRequestedVat: true,
  reverseChargeRequestedAt: true,
  reverseChargeApprovedVat: true,
  reverseChargeApprovedAt: true,
  reverseChargeApprovedById: true,
} as const;
