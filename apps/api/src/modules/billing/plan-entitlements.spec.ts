import {
  EntitlementCoop,
  entitlementsFor,
  isExemptFromPlanLimits,
  PLAN_ENTITLEMENTS,
  PLAN_LIMIT_CODE,
  PlanLimitException,
} from './plan-entitlements';

const UNLIMITED = { maxShareClasses: null, bankImport: true, branding: true };

// A coop created through the new onboarding: Stripe-billed, limits enforced.
function enforced(plan: string, extra: Partial<EntitlementCoop> = {}): EntitlementCoop {
  return { plan, slug: 'nieuwe-coop', billingMode: 'STRIPE', planLimitsEnforced: true, ...extra };
}

describe('isExemptFromPlanLimits', () => {
  it('exempts legacy FREE coops', () => {
    expect(isExemptFromPlanLimits(enforced('FREE'))).toBe(true);
  });

  it('exempts the demo coop by slug', () => {
    expect(isExemptFromPlanLimits(enforced('ESSENTIALS', { slug: 'demo' }))).toBe(true);
  });

  it('exempts invoiced coops', () => {
    expect(isExemptFromPlanLimits(enforced('ESSENTIALS', { billingMode: 'INVOICE' }))).toBe(true);
  });

  it('exempts coops created before limits shipped (planLimitsEnforced false or missing)', () => {
    expect(isExemptFromPlanLimits(enforced('ESSENTIALS', { planLimitsEnforced: false }))).toBe(
      true,
    );
    expect(isExemptFromPlanLimits({ plan: 'ESSENTIALS', slug: 'oud' })).toBe(true);
  });

  it('does not exempt an enforced Essentials coop', () => {
    expect(isExemptFromPlanLimits(enforced('ESSENTIALS'))).toBe(false);
  });
});

describe('entitlementsFor', () => {
  it('limits an enforced Essentials coop to 1 share class, no bank import, no branding', () => {
    expect(entitlementsFor(enforced('ESSENTIALS'))).toEqual({
      maxShareClasses: 1,
      bankImport: false,
      branding: false,
    });
  });

  it('applies the Essentials limits during the trial (future trialEndsAt)', () => {
    const trial = {
      ...enforced('ESSENTIALS'),
      trialEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    };
    expect(entitlementsFor(trial)).toEqual(PLAN_ENTITLEMENTS.ESSENTIALS);
  });

  it('gives Professional everything', () => {
    expect(entitlementsFor(enforced('PROFESSIONAL'))).toEqual(UNLIMITED);
  });

  it('gives a Bronsgroen-like coop (Professional, invoiced, no trial) everything', () => {
    const bronsgroen = {
      ...enforced('PROFESSIONAL', { slug: 'bronsgroen', billingMode: 'INVOICE' }),
      trialEndsAt: null,
    };
    expect(entitlementsFor(bronsgroen)).toEqual(UNLIMITED);
  });

  it.each([
    ['FREE', enforced('FREE')],
    ['demo', enforced('ESSENTIALS', { slug: 'demo' })],
    ['INVOICE', enforced('ESSENTIALS', { billingMode: 'INVOICE' })],
    ['not enforced', enforced('ESSENTIALS', { planLimitsEnforced: false })],
  ])('gives an exempt coop (%s) everything', (_label, coop) => {
    expect(entitlementsFor(coop)).toEqual(UNLIMITED);
  });
});

describe('PlanLimitException', () => {
  it('is a 403 with code PLAN_LIMIT and the feature', () => {
    const error = new PlanLimitException('bankImport');
    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toMatchObject({
      statusCode: 403,
      code: PLAN_LIMIT_CODE,
      feature: 'bankImport',
    });
    expect(error.getResponse()).not.toHaveProperty('limit');
  });

  it('carries the limit for share classes', () => {
    const error = new PlanLimitException('shareClasses', 1);
    expect(error.getResponse()).toMatchObject({
      code: 'PLAN_LIMIT',
      feature: 'shareClasses',
      limit: 1,
    });
  });
});
