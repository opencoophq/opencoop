import type { ProEntitlementCoop } from '../modules/custom-domains/pro-entitlement';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Coop billing states for `isProEntitled` tests. Dates are relative to the
 * moment this module loads, so "running" stays in the future for any test run.
 */
export const ENTITLEMENT = {
  /** Professional with an ACTIVE Stripe subscription. */
  pro: {
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { status: 'ACTIVE', lapsedAt: null },
  },
  /** Professional billed by invoice: no Stripe subscription needed. */
  proInvoiced: {
    plan: 'PROFESSIONAL',
    billingMode: 'INVOICE',
    trialEndsAt: null,
    subscription: null,
  },
  /** Professional inside a running trial, nothing paid yet. */
  proTrialRunning: {
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: new Date(Date.now() + 10 * DAY_MS),
    subscription: null,
  },
  /** Professional whose subscription lapsed (PAST_DUE) past the 14-day grace (#354). */
  proLapsed: {
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { status: 'PAST_DUE', lapsedAt: new Date(Date.now() - 15 * DAY_MS) },
  },
  /** Professional whose subscription was cancelled. */
  proCanceled: {
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { status: 'CANCELED', lapsedAt: null },
  },
  /** Professional whose trial ended unpaid (only the TRIALING checkout placeholder). */
  proTrialExpired: {
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: new Date(Date.now() - DAY_MS),
    subscription: { status: 'TRIALING', lapsedAt: null },
  },
  /** Essentials with an ACTIVE subscription. */
  essentials: {
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { status: 'ACTIVE', lapsedAt: null },
  },
  /** Essentials inside the 30-day trial (EE-75 signup default). */
  essentialsTrial: {
    plan: 'ESSENTIALS',
    billingMode: 'STRIPE',
    trialEndsAt: new Date(Date.now() + 10 * DAY_MS),
    subscription: null,
  },
  /** Legacy FREE coop: exempt from plan limits, but not Professional. */
  free: {
    plan: 'FREE',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: null,
  },
} satisfies Record<string, ProEntitlementCoop>;

export type EntitlementState = keyof typeof ENTITLEMENT;

export const ENTITLED_STATES: EntitlementState[] = ['pro', 'proInvoiced', 'proTrialRunning'];
export const NOT_ENTITLED_STATES: EntitlementState[] = [
  'proLapsed',
  'proCanceled',
  'proTrialExpired',
  'essentials',
  'essentialsTrial',
  'free',
];

/**
 * The `isProEntitled` columns for `plan` in good standing (ACTIVE subscription).
 * For specs that vary only the plan. Spread it where a fixture used `plan`.
 */
export function withPlan(plan: string | null): ProEntitlementCoop {
  return {
    plan,
    billingMode: 'STRIPE',
    trialEndsAt: null,
    subscription: { status: 'ACTIVE', lapsedAt: null },
  };
}
