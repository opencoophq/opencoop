export interface BillingActionsInput {
  plan?: string | null;
  billingMode?: string | null;
  subscription?: { status?: string | null } | null;
  /** False when the user lacks canManageSettings: every action is hidden. Default true. */
  canManage?: boolean;
}

export interface BillingActions {
  /** Show the plan picker that starts a Stripe checkout. */
  showSubscribe: boolean;
  /** Show the "fix payment" button (opens the Stripe portal). */
  showFixPayment: boolean;
  /** Show the Essentials to Professional upgrade. */
  showUpgrade: boolean;
  /** Show the manage billing (Stripe portal) card. */
  showPortal: boolean;
}

const NONE: BillingActions = {
  showSubscribe: false,
  showFixPayment: false,
  showUpgrade: false,
  showPortal: false,
};

/**
 * Which billing actions a coop admin sees.
 * TRIALING is only a checkout placeholder (nothing paid), so it counts as "can subscribe".
 * INVOICE coops see nothing; FREE coops see no subscribe or upgrade.
 */
export function getBillingActions(billing: BillingActionsInput | null | undefined): BillingActions {
  if (!billing || billing.billingMode === 'INVOICE' || billing.canManage === false) return NONE;
  const status = billing.subscription?.status ?? null;
  const hasSubscription = !!billing.subscription;
  const isFree = billing.plan === 'FREE';
  return {
    showSubscribe: !isFree && (!hasSubscription || status === 'CANCELED' || status === 'TRIALING'),
    showFixPayment: status === 'PAST_DUE' || status === 'UNPAID',
    showUpgrade: billing.plan === 'ESSENTIALS' && status === 'ACTIVE',
    showPortal: hasSubscription,
  };
}
