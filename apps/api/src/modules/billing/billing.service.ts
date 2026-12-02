import {
  Injectable,
  Inject,
  Optional,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { computeIsReadOnly } from '../auth/compute-readonly';
import { nextLapsedAt } from './signup-grace';
import { STRIPE_CLIENT } from './stripe.provider';
import { AppUrlService } from '../../common/urls/app-url.service';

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
    case 'incomplete_expired':
      return 'INCOMPLETE';
    case 'trialing':
      return 'TRIALING';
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
  constructor(
    private prisma: PrismaService,
    @Inject(STRIPE_CLIENT) @Optional() private stripe: Stripe | null,
    private readonly urls: AppUrlService,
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

    // Get or create Stripe customer
    let stripeCustomerId: string;
    if (coop.subscription?.stripeCustomerId) {
      stripeCustomerId = coop.subscription.stripeCustomerId;
    } else {
      const customer = await this.requireStripe().customers.create({
        metadata: { coopId: coop.id },
        name: coop.name,
      });
      stripeCustomerId = customer.id;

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

    const session = await this.requireStripe().checkout.sessions.create({
      customer: stripeCustomerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1, tax_rates: [taxRateId] }],
      success_url: `${frontendUrl}/dashboard/admin/billing?success=true`,
      cancel_url: `${frontendUrl}/dashboard/admin/billing?canceled=true`,
      metadata: { coopId, plan, billingPeriod },
      subscription_data: {
        metadata: { coopId, plan, billingPeriod },
        default_tax_rates: [taxRateId],
      },
    });

    if (!session.url) {
      throw new BadRequestException('Failed to create checkout session');
    }

    return { url: session.url };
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

  async getBillingInfo(coopId: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      include: { subscription: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');

    return {
      plan: coop.plan,
      billingMode: coop.billingMode,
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

  async handleCheckoutCompleted(session: Stripe.Checkout.Session) {
    const coopId = session.metadata?.coopId;
    if (!coopId) return;

    const subscriptionId = typeof session.subscription === 'string'
      ? session.subscription
      : (session.subscription as Stripe.Subscription | null)?.id;
    if (!subscriptionId) return;

    const stripeSub = await this.requireStripe().subscriptions.retrieve(subscriptionId);
    const period = getItemPeriod(stripeSub);

    // The plan the customer paid for. A trial coop is on ESSENTIALS; without
    // this a coop that buys Professional would stay limited. Never for a FREE
    // or invoiced coop: a checkout opened before checkout was refused for them
    // must not turn Bronsgroen, Billberge or demo into a paying, lockable coop.
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { plan: true, billingMode: true },
    });
    const syncPlan = coop && coop.plan !== 'FREE' && coop.billingMode !== 'INVOICE';
    const plan = syncPlan ? paidPlanFrom(session.metadata?.plan) : null;

    await this.prisma.$transaction([
      this.prisma.subscription.update({
        where: { coopId },
        data: {
          stripeSubscriptionId: subscriptionId,
          status: 'ACTIVE',
          lapsedAt: null,
          stripePriceId: stripeSub.items.data[0]?.price.id,
          currentPeriodStart: period.start,
          currentPeriodEnd: period.end,
        },
      }),
      ...(plan ? [this.prisma.coop.update({ where: { id: coopId }, data: { plan } })] : []),
    ]);
  }

  async handleInvoicePaid(invoice: Stripe.Invoice) {
    const subscriptionId = getSubscriptionIdFromInvoice(invoice);
    if (!subscriptionId) return;

    const subscription = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscriptionId },
    });
    if (!subscription) return;

    const stripeSub = await this.requireStripe().subscriptions.retrieve(subscriptionId);
    const period = getItemPeriod(stripeSub);

    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: {
        status: 'ACTIVE',
        lapsedAt: null,
        currentPeriodStart: period.start,
        currentPeriodEnd: period.end,
      },
    });
  }

  async handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
    const subscriptionId = getSubscriptionIdFromInvoice(invoice);
    if (!subscriptionId) return;

    const existing = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscriptionId },
    });
    if (!existing) return;

    const now = new Date();
    await this.prisma.subscription.update({
      where: { id: existing.id },
      data: {
        status: 'PAST_DUE',
        lapsedAt: nextLapsedAt('PAST_DUE', existing.lapsedAt, now),
      },
    });
  }

  async handleSubscriptionUpdated(subscription: Stripe.Subscription) {
    const existing = await this.prisma.subscription.findUnique({
      where: { stripeSubscriptionId: subscription.id },
    });
    if (!existing) return;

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
      const base = coop.trialEndsAt && coop.trialEndsAt > new Date() ? coop.trialEndsAt : new Date();
      updateData.trialEndsAt = new Date(base.getTime() + data.extendTrialDays * 24 * 60 * 60 * 1000);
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

    return this.prisma.coop.update({
      where: { id: coopId },
      data: updateData,
      select: {
        id: true,
        plan: true,
        billingMode: true,
        trialEndsAt: true,
      },
    });
  }
}
