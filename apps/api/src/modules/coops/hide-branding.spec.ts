import { canSetHideBranding, effectiveHideBranding } from './hide-branding';

describe('hide-branding', () => {
  it('only Professional may set it', () => {
    expect(canSetHideBranding('PROFESSIONAL')).toBe(true);
    expect(canSetHideBranding('ESSENTIALS')).toBe(false);
    expect(canSetHideBranding('FREE')).toBe(false);
    expect(canSetHideBranding(null)).toBe(false);
    expect(canSetHideBranding(undefined)).toBe(false);
  });

  it('is effective only when stored true and the plan is Professional', () => {
    expect(effectiveHideBranding({ hideBranding: true, plan: 'PROFESSIONAL' })).toBe(true);
    expect(effectiveHideBranding({ hideBranding: false, plan: 'PROFESSIONAL' })).toBe(false);
  });

  it('turns off after a downgrade while the stored value stays true', () => {
    expect(effectiveHideBranding({ hideBranding: true, plan: 'ESSENTIALS' })).toBe(false);
    expect(effectiveHideBranding({ hideBranding: true, plan: 'FREE' })).toBe(false);
  });

  it('is false for missing input', () => {
    expect(effectiveHideBranding(null)).toBe(false);
    expect(effectiveHideBranding(undefined)).toBe(false);
    expect(effectiveHideBranding({ plan: 'PROFESSIONAL' })).toBe(false);
    expect(effectiveHideBranding({ hideBranding: true })).toBe(false);
  });
});
