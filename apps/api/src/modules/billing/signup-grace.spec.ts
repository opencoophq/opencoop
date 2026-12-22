import { computeIsReadOnly } from '../auth/compute-readonly';
import { mapStripeSubscriptionStatus } from './billing.service';
import {
  LAPSED_SIGNUP_GRACE_MS,
  PUBLIC_SIGNUP_CLOSED_MESSAGE,
  PublicSignupClosedException,
  isLapsedSubscriptionStatus,
  nextLapsedAt,
  publicSignupClosed as publicSignupClosedFull,
  refusePublicSignupIfLapsed,
} from './signup-grace';

type ClosedInput = Parameters<typeof publicSignupClosedFull>[0];

/** A paid Stripe coop with no trial left, unless the case overrides it. */
const STRIPE_COOP = { slug: 'some-coop', billingMode: 'STRIPE', trialEndsAt: null };

function publicSignupClosed(
  input: Omit<ClosedInput, 'slug' | 'billingMode' | 'trialEndsAt'> & Partial<ClosedInput>,
): boolean {
  return publicSignupClosedFull({ ...STRIPE_COOP, ...input });
}

const lapsedAt = new Date('2026-03-01T12:00:00.000Z');
const graceEnds = new Date(lapsedAt.getTime() + LAPSED_SIGNUP_GRACE_MS);

describe('lapsed public signup grace', () => {
  it('is a single 14-day constant', () => {
    expect(LAPSED_SIGNUP_GRACE_MS).toBe(14 * 24 * 60 * 60 * 1000);
  });

  it('refuses with a message a visitor can act on', () => {
    expect(new PublicSignupClosedException().getResponse()).toMatchObject({
      code: 'SIGNUP_CLOSED',
      message: PUBLIC_SIGNUP_CLOSED_MESSAGE,
    });
  });

  it.each(['PAST_DUE', 'CANCELED', 'UNPAID', 'INCOMPLETE'])(
    'accepts %s until the grace instant and refuses at that instant',
    (status) => {
      const base = { plan: 'PROFESSIONAL' as const, subscriptionStatus: status, lapsedAt };
      expect(publicSignupClosed({ ...base, now: new Date(graceEnds.getTime() - 1) })).toBe(false);
      expect(publicSignupClosed({ ...base, now: graceEnds })).toBe(true);
      expect(publicSignupClosed({ ...base, now: new Date(graceEnds.getTime() + 1) })).toBe(true);
    },
  );

  it('refuses a lapsed paid coop when the lapse timestamp was not recorded', () => {
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        subscriptionStatus: 'UNPAID',
        lapsedAt: null,
        now: lapsedAt,
      }),
    ).toBe(true);
  });

  it('keeps signups open for FREE, active, and trialing or subscription-less coops inside their trial', () => {
    const trialRuns = new Date(graceEnds.getTime() + 60_000);
    expect(
      publicSignupClosed({
        plan: 'FREE',
        subscriptionStatus: 'CANCELED',
        lapsedAt,
        now: graceEnds,
      }),
    ).toBe(false);
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        subscriptionStatus: 'ACTIVE',
        lapsedAt,
        now: graceEnds,
      }),
    ).toBe(false);
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        subscriptionStatus: 'TRIALING',
        lapsedAt: null,
        trialEndsAt: trialRuns,
        now: graceEnds,
      }),
    ).toBe(false);
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        subscriptionStatus: null,
        lapsedAt: null,
        trialEndsAt: trialRuns,
        now: graceEnds,
      }),
    ).toBe(false);
    expect(
      publicSignupClosed({ plan: null, subscriptionStatus: 'CANCELED', lapsedAt, now: graceEnds }),
    ).toBe(false);
  });

  it('gives admin access the same 14-day grace only for PAST_DUE (#354)', () => {
    const justLapsed = new Date();
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        subscriptionStatus: 'PAST_DUE',
        lapsedAt: justLapsed,
        now: new Date(justLapsed.getTime() + 1000),
      }),
    ).toBe(false);
    expect(
      computeIsReadOnly({
        plan: 'ESSENTIALS',
        trialEndsAt: new Date(Date.now() - 60_000),
        subscription: { status: 'PAST_DUE', lapsedAt: justLapsed },
        billingMode: 'STRIPE',
      }),
    ).toBe(false);
    expect(
      computeIsReadOnly({
        plan: 'ESSENTIALS',
        trialEndsAt: new Date(Date.now() - 60_000),
        subscription: { status: 'CANCELED', lapsedAt: justLapsed },
        billingMode: 'STRIPE',
      }),
    ).toBe(true);
  });

  it('starts the lapse clock once and clears it when the subscription recovers', () => {
    const now = new Date('2026-04-01T00:00:00.000Z');
    expect(nextLapsedAt('PAST_DUE', null, now)).toEqual(now);
    expect(nextLapsedAt('CANCELED', lapsedAt, now)).toEqual(lapsedAt);
    expect(nextLapsedAt('ACTIVE', lapsedAt, now)).toBeNull();
    expect(nextLapsedAt('TRIALING', lapsedAt, now)).toBeNull();
  });
});

describe('unknown Stripe statuses stay fail-closed', () => {
  it.each([
    'paused',
    'incomplete_expired',
    'no_such_status',
    'canceled',
    'unpaid',
    'past_due',
    'incomplete',
  ])('maps %s onto a lapsed signup status', (status) => {
    const mapped = mapStripeSubscriptionStatus(status);
    expect(mapped).not.toBe('ACTIVE');
    expect(isLapsedSubscriptionStatus(mapped)).toBe(true);
  });

  it('does not treat active or trialing as lapsed', () => {
    expect(isLapsedSubscriptionStatus(mapStripeSubscriptionStatus('active'))).toBe(false);
    expect(isLapsedSubscriptionStatus(mapStripeSubscriptionStatus('trialing'))).toBe(false);
  });
});

describe('public signup after the 30-day trial (EE-75)', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const ended = new Date(now.getTime() - 60_000);
  const running = new Date(now.getTime() + 60_000);

  it('closes at trial end with no subscription, without grace', () => {
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        trialEndsAt: ended,
        subscriptionStatus: null,
        lapsedAt: null,
        now,
      }),
    ).toBe(true);
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        trialEndsAt: now,
        subscriptionStatus: null,
        lapsedAt: null,
        now,
      }),
    ).toBe(true);
  });

  it('closes after the trial when only the TRIALING checkout placeholder exists', () => {
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        trialEndsAt: ended,
        subscriptionStatus: 'TRIALING',
        lapsedAt: null,
        now,
      }),
    ).toBe(true);
  });

  it('closes a paid coop with no trial date and no subscription (matches computeIsReadOnly)', () => {
    const input = {
      plan: 'PROFESSIONAL',
      trialEndsAt: null,
      subscriptionStatus: null,
      lapsedAt: null,
      now,
    };
    expect(publicSignupClosed(input)).toBe(true);
    expect(
      computeIsReadOnly({
        plan: 'PROFESSIONAL',
        trialEndsAt: null,
        subscription: null,
        billingMode: 'STRIPE',
      }),
    ).toBe(true);
  });

  it('stays open while the trial runs', () => {
    expect(
      publicSignupClosed({
        plan: 'ESSENTIALS',
        trialEndsAt: running,
        subscriptionStatus: null,
        lapsedAt: null,
        now,
      }),
    ).toBe(false);
  });

  it('stays open after the trial with an ACTIVE subscription', () => {
    expect(
      publicSignupClosed({
        plan: 'PROFESSIONAL',
        trialEndsAt: ended,
        subscriptionStatus: 'ACTIVE',
        lapsedAt: null,
        now,
      }),
    ).toBe(false);
  });

  it.each([
    ['FREE', { plan: 'FREE' }],
    ['INVOICE', { plan: 'PROFESSIONAL', billingMode: 'INVOICE' }],
    ['the demo coop', { plan: 'ESSENTIALS', slug: 'demo' }],
  ])('never closes for %s, even with an ended trial or lapsed subscription', (_label, coop) => {
    for (const sub of [
      { subscriptionStatus: null, lapsedAt: null },
      { subscriptionStatus: 'TRIALING', lapsedAt: null },
      { subscriptionStatus: 'CANCELED', lapsedAt: null },
    ]) {
      expect(publicSignupClosed({ ...coop, trialEndsAt: ended, ...sub, now })).toBe(false);
      expect(publicSignupClosed({ ...coop, trialEndsAt: null, ...sub, now })).toBe(false);
    }
  });

  it('keeps the 14-day grace for a lapsed subscription after the trial', () => {
    const base = {
      plan: 'ESSENTIALS',
      trialEndsAt: ended,
      subscriptionStatus: 'PAST_DUE',
      lapsedAt,
    };
    expect(publicSignupClosed({ ...base, now: new Date(graceEnds.getTime() - 1) })).toBe(false);
    expect(publicSignupClosed({ ...base, now: graceEnds })).toBe(true);
  });
});

describe('refusePublicSignupIfLapsed', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const ended = new Date(now.getTime() - 60_000);

  function prismaWith(sub: { status: string; lapsedAt: Date | null } | null) {
    return { subscription: { findUnique: jest.fn().mockResolvedValue(sub) } };
  }
  const coop = {
    id: 'coop-1',
    plan: 'ESSENTIALS',
    slug: 'some-coop',
    billingMode: 'STRIPE',
    trialEndsAt: ended,
  };

  it('refuses an ended trial with no subscription', async () => {
    await expect(refusePublicSignupIfLapsed(prismaWith(null), coop, now)).rejects.toBeInstanceOf(
      PublicSignupClosedException,
    );
  });

  it('accepts the same coop once its subscription is ACTIVE', async () => {
    await expect(
      refusePublicSignupIfLapsed(prismaWith({ status: 'ACTIVE', lapsedAt: null }), coop, now),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['FREE', { plan: 'FREE' }],
    ['INVOICE', { billingMode: 'INVOICE' }],
    ['demo', { slug: 'demo' }],
  ])('accepts %s without reading the subscription', async (_label, override) => {
    const prisma = prismaWith(null);
    await expect(
      refusePublicSignupIfLapsed(prisma, { ...coop, ...override }, now),
    ).resolves.toBeUndefined();
    expect(prisma.subscription.findUnique).not.toHaveBeenCalled();
  });
});
