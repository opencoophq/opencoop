import { isPlanLimitError, parsePlanLimitError } from './plan-limit';

describe('parsePlanLimitError', () => {
  it('reads a share class limit with its number', () => {
    expect(
      parsePlanLimitError({
        statusCode: 403,
        code: 'PLAN_LIMIT',
        feature: 'shareClasses',
        limit: 1,
        message: 'x',
      }),
    ).toEqual({ feature: 'shareClasses', limit: 1 });
  });

  it('reads the features without a limit', () => {
    expect(parsePlanLimitError({ code: 'PLAN_LIMIT', feature: 'bankImport' })).toEqual({
      feature: 'bankImport',
    });
    expect(parsePlanLimitError({ code: 'PLAN_LIMIT', feature: 'branding' })).toEqual({
      feature: 'branding',
    });
  });

  it('ignores a limit that is not a finite number', () => {
    expect(
      parsePlanLimitError({ code: 'PLAN_LIMIT', feature: 'shareClasses', limit: '1' }),
    ).toEqual({
      feature: 'shareClasses',
    });
    expect(
      parsePlanLimitError({ code: 'PLAN_LIMIT', feature: 'shareClasses', limit: NaN }),
    ).toEqual({
      feature: 'shareClasses',
    });
  });

  it('returns null for other codes, unknown features and non-objects', () => {
    expect(parsePlanLimitError({ code: 'SUBSCRIPTION_REQUIRED' })).toBeNull();
    expect(parsePlanLimitError({ code: 'PLAN_LIMIT', feature: 'dividends' })).toBeNull();
    expect(parsePlanLimitError({ code: 'PLAN_LIMIT' })).toBeNull();
    expect(parsePlanLimitError(null)).toBeNull();
    expect(parsePlanLimitError(undefined)).toBeNull();
    expect(parsePlanLimitError('PLAN_LIMIT')).toBeNull();
  });
});

describe('isPlanLimitError', () => {
  it('recognises an Error carrying the PLAN_LIMIT code', () => {
    const err = Object.assign(new Error('x'), { code: 'PLAN_LIMIT' });
    expect(isPlanLimitError(err)).toBe(true);
    expect(isPlanLimitError(new Error('x'))).toBe(false);
    expect(isPlanLimitError('PLAN_LIMIT')).toBe(false);
    expect(isPlanLimitError(null)).toBe(false);
  });
});
