import {
  ENTITLED_STATES,
  ENTITLEMENT,
  NOT_ENTITLED_STATES,
} from '../../test-utils/pro-entitlement';
import { effectiveHideBranding } from './hide-branding';

describe('effectiveHideBranding', () => {
  it.each(ENTITLED_STATES)('hides branding for a stored true on %s', (state) => {
    expect(effectiveHideBranding({ ...ENTITLEMENT[state], hideBranding: true })).toBe(true);
  });

  it('is false when the stored value is false', () => {
    expect(effectiveHideBranding({ ...ENTITLEMENT.pro, hideBranding: false })).toBe(false);
    expect(effectiveHideBranding({ ...ENTITLEMENT.pro, hideBranding: null })).toBe(false);
  });

  it.each(NOT_ENTITLED_STATES)(
    'shows branding again on %s while the stored value stays true',
    (state) => {
      expect(effectiveHideBranding({ ...ENTITLEMENT[state], hideBranding: true })).toBe(false);
    },
  );

  it('is false for missing input', () => {
    expect(effectiveHideBranding(null)).toBe(false);
    expect(effectiveHideBranding(undefined)).toBe(false);
  });
});
