import { ForbiddenException } from '@nestjs/common';

/**
 * Single source of truth for what each plan may use (EE-75).
 *
 * Dividends are not listed: `DividendPeriod` has `@@unique([coopId, year])`, so
 * every plan is already limited to one dividend period per dividend year by the
 * database. An Essentials limit here would never trigger.
 */
export type PlanFeature = 'bankImport' | 'branding';
export type PlanLimitKind = PlanFeature | 'shareClasses';

export interface PlanEntitlements {
  /** null = unlimited */
  maxShareClasses: number | null;
  bankImport: boolean;
  branding: boolean;
}

const UNLIMITED: PlanEntitlements = { maxShareClasses: null, bankImport: true, branding: true };

export const PLAN_ENTITLEMENTS: Record<'ESSENTIALS' | 'PROFESSIONAL', PlanEntitlements> = {
  // Also applies during the 30-day trial: a trial coop is on ESSENTIALS.
  ESSENTIALS: { maxShareClasses: 1, bankImport: false, branding: false },
  PROFESSIONAL: UNLIMITED,
};

/** Slug of the public demo coop (Zonnecoöperatie Vlaanderen). */
export const DEMO_COOP_SLUG = 'demo';

export const PLAN_LIMIT_CODE = 'PLAN_LIMIT';

export interface EntitlementCoop {
  plan: string;
  slug: string;
  billingMode?: string | null;
  planLimitsEnforced?: boolean | null;
}

/**
 * The one place that decides who is exempt from plan limits:
 * - legacy FREE coops (Bronsgroen, Zukunftdorf Billberge) keep everything;
 * - the demo coop keeps working as a showcase;
 * - invoiced customers (billingMode INVOICE) are billed outside Stripe;
 * - coops created before limits shipped (planLimitsEnforced = false) are grandfathered.
 */
export function isExemptFromPlanLimits(coop: EntitlementCoop): boolean {
  if (coop.plan === 'FREE') return true;
  if (coop.slug === DEMO_COOP_SLUG) return true;
  if (coop.billingMode === 'INVOICE') return true;
  if (!coop.planLimitsEnforced) return true;
  return false;
}

export function entitlementsFor(coop: EntitlementCoop): PlanEntitlements {
  if (isExemptFromPlanLimits(coop)) return UNLIMITED;
  return PLAN_ENTITLEMENTS[coop.plan as 'ESSENTIALS' | 'PROFESSIONAL'] ?? UNLIMITED;
}

/** 403 with a stable code the web app translates and turns into an upgrade prompt. */
export class PlanLimitException extends ForbiddenException {
  constructor(feature: PlanLimitKind, limit?: number) {
    super({
      statusCode: 403,
      error: 'Forbidden',
      code: PLAN_LIMIT_CODE,
      feature,
      ...(limit !== undefined ? { limit } : {}),
      message:
        feature === 'shareClasses'
          ? `Your plan allows ${limit ?? 1} share class. Upgrade to Professional for more.`
          : `This feature is part of Professional. Upgrade to Professional to use it.`,
    });
  }
}
