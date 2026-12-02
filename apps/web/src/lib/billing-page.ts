export interface TrialLineInput {
  plan?: string | null;
  billingMode?: string | null;
  trialEndsAt?: string | null;
  subscription?: { status?: string | null } | null;
}

export function trialDaysLeft(billing: TrialLineInput | null | undefined, now: Date): number {
  if (!billing?.trialEndsAt) return 0;
  const ends = new Date(billing.trialEndsAt).getTime();
  if (Number.isNaN(ends)) return 0;
  return Math.max(0, Math.ceil((ends - now.getTime()) / (1000 * 60 * 60 * 24)));
}

/**
 * Show the "trial ends" line and trial badge.
 * A Stripe paid trial is stored as ACTIVE, so ACTIVE hides the line.
 * FREE and invoiced coops have no trial.
 */
export function showTrialLine(billing: TrialLineInput | null | undefined, now: Date): boolean {
  if (!billing || billing.plan === 'FREE' || billing.billingMode === 'INVOICE') return false;
  if (billing.subscription?.status === 'ACTIVE') return false;
  return trialDaysLeft(billing, now) > 0;
}

export type PollResult = 'active' | 'timeout';

export interface PollOptions<T extends { subscription?: { status?: string | null } | null }> {
  fetchBilling: () => Promise<T>;
  timeoutMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Receives the last successfully fetched value. */
  onFetched?: (value: T) => void;
  /** Stop polling when this returns true. */
  isCancelled?: () => boolean;
}

/**
 * Poll the billing endpoint until the subscription is ACTIVE or the timeout passes.
 * A failed fetch keeps polling. A cancelled poll returns 'timeout'.
 */
export async function pollBillingUntilActive<
  T extends { subscription?: { status?: string | null } | null },
>({
  fetchBilling,
  timeoutMs = 20000,
  intervalMs = 2000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  onFetched,
  isCancelled,
}: PollOptions<T>): Promise<PollResult> {
  const start = now();
  for (;;) {
    if (isCancelled?.()) return 'timeout';
    try {
      const value = await fetchBilling();
      onFetched?.(value);
      if (value?.subscription?.status === 'ACTIVE') return 'active';
    } catch {
      // keep polling until the timeout
    }
    if (now() - start >= timeoutMs) return 'timeout';
    await sleep(intervalMs);
  }
}

/** Query flag on the billing link in the payment-action-required email. */
export const CONFIRM_PAYMENT_ACTION = 'confirm-payment';

/**
 * Send the user to a Stripe page that can complete a pending payment (3-D Secure).
 * `requestLink` asks the API for the open invoice's hosted URL, or a portal session
 * when Stripe has none. Returns true when the user was sent away.
 */
export async function startPaymentConfirmation({
  requestLink,
  navigate,
}: {
  requestLink: () => Promise<{ url?: string | null } | null | undefined>;
  navigate: (url: string) => void;
}): Promise<boolean> {
  try {
    const link = await requestLink();
    if (!link?.url) return false;
    navigate(link.url);
    return true;
  } catch {
    return false;
  }
}
