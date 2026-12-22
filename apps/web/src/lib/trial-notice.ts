/** Days before the trial ends from which the dashboard banner shows. */
export const TRIAL_NOTICE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrialNoticeCoop {
  plan?: string | null;
  trialEndsAt?: string | null;
  isReadOnly?: boolean | null;
  /** Stripe subscription status, when the API sends it. */
  subscriptionStatus?: string | null;
  /** 'INVOICE' for coops billed outside Stripe, when the API sends it. */
  billingMode?: string | null;
}

export type TrialNotice =
  | { kind: 'pastDue' }
  | { kind: 'readOnly' }
  | { kind: 'trial'; daysLeft: number };

/** Whole days left, rounded up: 0 means the trial ends now, 1 means it ends within a day. */
export function trialDaysLeft(trialEndsAt: string, now: Date = new Date()): number | null {
  const end = new Date(trialEndsAt).getTime();
  if (Number.isNaN(end)) return null;
  return Math.ceil((end - now.getTime()) / DAY_MS);
}

/**
 * Which billing notice a coop admin sees, if any.
 * - pastDue: renewal failed (PAST_DUE), shown before read-only and trial;
 * - read-only: always shown (unless the coop is FREE or invoiced);
 * - trial: from 7 days before trialEndsAt, while there is no active subscription;
 * - FREE coops, invoiced coops and coops without trialEndsAt see nothing.
 */
export function getTrialNotice(coop: TrialNoticeCoop, now: Date = new Date()): TrialNotice | null {
  if (!coop || coop.plan === 'FREE') return null;
  if (coop.billingMode === 'INVOICE') return null;
  if (coop.subscriptionStatus === 'PAST_DUE') return { kind: 'pastDue' };
  if (coop.isReadOnly) return { kind: 'readOnly' };
  if (coop.subscriptionStatus === 'ACTIVE') return null;
  if (!coop.trialEndsAt) return null;
  const daysLeft = trialDaysLeft(coop.trialEndsAt, now);
  if (daysLeft === null || daysLeft < 0 || daysLeft > TRIAL_NOTICE_DAYS) return null;
  return { kind: 'trial', daysLeft };
}
