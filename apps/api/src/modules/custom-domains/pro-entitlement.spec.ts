import {
  ENTITLED_STATES,
  ENTITLEMENT,
  NOT_ENTITLED_STATES,
} from '../../test-utils/pro-entitlement';
import { isProEntitled } from './pro-entitlement';

describe('isProEntitled', () => {
  it.each(ENTITLED_STATES)('is true for %s', (state) => {
    expect(isProEntitled(ENTITLEMENT[state])).toBe(true);
  });

  it.each(NOT_ENTITLED_STATES)('is false for %s', (state) => {
    expect(isProEntitled(ENTITLEMENT[state])).toBe(false);
  });

  it('is false for a Pro trial that ends right now (no grace)', () => {
    expect(
      isProEntitled({ ...ENTITLEMENT.proTrialRunning, trialEndsAt: new Date(Date.now() - 1) }),
    ).toBe(false);
  });

  it('is false for Professional with no subscription and no trial', () => {
    expect(isProEntitled({ ...ENTITLEMENT.pro, subscription: null })).toBe(false);
  });

  it.each(['UNPAID', 'INCOMPLETE', 'TRIALING'])(
    'is false for Professional with subscription %s after the trial',
    (status) => {
      expect(isProEntitled({ ...ENTITLEMENT.pro, subscription: { status, lapsedAt: null } })).toBe(
        false,
      );
    },
  );

  it('stays entitled while a PAST_DUE subscription is inside the 14-day grace (#354)', () => {
    const lapsedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    expect(
      isProEntitled({ ...ENTITLEMENT.pro, subscription: { status: 'PAST_DUE', lapsedAt } }),
    ).toBe(true);
  });

  it('does not match a lower-case plan', () => {
    expect(isProEntitled({ ...ENTITLEMENT.pro, plan: 'professional' })).toBe(false);
  });

  it('is false for missing input', () => {
    expect(isProEntitled(null)).toBe(false);
    expect(isProEntitled(undefined)).toBe(false);
    expect(isProEntitled({ ...ENTITLEMENT.pro, plan: null })).toBe(false);
  });
});
