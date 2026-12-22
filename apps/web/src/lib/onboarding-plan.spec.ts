import { onboardingCanonicalQuery, resolveOnboardingPlan } from './onboarding-plan';

describe('resolveOnboardingPlan', () => {
  it.each(['free', 'professional', 'essentials', 'bogus', '', null, undefined])(
    'maps %p to essentials',
    (raw) => {
      expect(resolveOnboardingPlan(raw)).toBe('essentials');
    },
  );
});

describe('onboardingCanonicalQuery', () => {
  it('leaves plan=essentials alone', () => {
    expect(onboardingCanonicalQuery('plan=essentials')).toBeNull();
    expect(onboardingCanonicalQuery('?plan=essentials&billing=monthly')).toBeNull();
  });

  it('rewrites free, professional, unknown and missing plans', () => {
    expect(onboardingCanonicalQuery('plan=free')).toBe('plan=essentials');
    expect(onboardingCanonicalQuery('plan=professional')).toBe('plan=essentials');
    expect(onboardingCanonicalQuery('plan=bogus')).toBe('plan=essentials');
    expect(onboardingCanonicalQuery('')).toBe('plan=essentials');
  });

  it('keeps other parameters', () => {
    expect(onboardingCanonicalQuery('plan=free&billing=monthly')).toBe(
      'plan=essentials&billing=monthly',
    );
  });

  it('collapses a repeated plan parameter', () => {
    expect(onboardingCanonicalQuery('plan=essentials&plan=free')).toBe('plan=essentials');
  });
});
