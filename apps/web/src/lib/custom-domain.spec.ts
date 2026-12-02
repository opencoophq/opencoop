import {
  customDomainBadgeVariant,
  customDomainErrorKey,
  customDomainReasonKey,
} from './custom-domain';

describe('customDomainBadgeVariant', () => {
  it('maps each status', () => {
    expect(customDomainBadgeVariant('ACTIVE')).toBe('default');
    expect(customDomainBadgeVariant('FAILED')).toBe('destructive');
    expect(customDomainBadgeVariant('PENDING_DNS')).toBe('secondary');
    expect(customDomainBadgeVariant('PENDING_CERT')).toBe('secondary');
    expect(customDomainBadgeVariant('NONE')).toBe('outline');
  });
});

describe('customDomainReasonKey', () => {
  it('maps known codes and ignores unknown or empty ones', () => {
    expect(customDomainReasonKey('proof_missing')).toBe('reason.proof_missing');
    expect(customDomainReasonKey('toString')).toBeNull();
    expect(customDomainReasonKey('nope')).toBeNull();
    expect(customDomainReasonKey(null)).toBeNull();
  });
});

describe('customDomainErrorKey', () => {
  it('maps API codes', () => {
    expect(customDomainErrorKey({ code: 'DOMAIN_UNAVAILABLE' })).toBe('errors.DOMAIN_UNAVAILABLE');
    expect(customDomainErrorKey({ code: 'CUSTOM_DOMAINS_UNAVAILABLE' })).toBe(
      'errors.CUSTOM_DOMAINS_UNAVAILABLE',
    );
  });
  it('maps INVALID_DOMAIN by reason with a safe fallback', () => {
    expect(customDomainErrorKey({ code: 'INVALID_DOMAIN', reason: 'apex_domain' })).toBe(
      'errors.INVALID_DOMAIN.apex_domain',
    );
    expect(customDomainErrorKey({ code: 'INVALID_DOMAIN', reason: 'x' })).toBe(
      'errors.INVALID_DOMAIN.invalid',
    );
  });
  it('falls back to generic', () => {
    expect(customDomainErrorKey(undefined)).toBe('errors.generic');
    expect(customDomainErrorKey(new Error('x'))).toBe('errors.generic');
    expect(customDomainErrorKey({ code: 'constructor' })).toBe('errors.generic');
  });
});
