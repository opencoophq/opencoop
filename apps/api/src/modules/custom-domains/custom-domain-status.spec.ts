import { isCustomDomainReason, mapCustomDomainStatus } from './custom-domain-status';

function cf(status: string, ssl: string | null) {
  return {
    status,
    ssl:
      ssl === null
        ? null
        : {
            id: 'ssl-1',
            status: ssl,
            method: 'http',
            type: 'dv',
            validationRecords: [],
            validationErrors: [],
          },
  };
}

describe('mapCustomDomainStatus', () => {
  it.each([
    ['blocked', 'hostname_blocked'],
    ['moved', 'hostname_moved'],
    ['deleted', 'hostname_deleted'],
    ['pending_deletion', 'hostname_deleted'],
  ])('fails a %s hostname with %s, even with an active certificate and proof', (status, reason) => {
    expect(mapCustomDomainStatus(cf(status, 'active'), 'ok')).toEqual({ status: 'FAILED', reason });
  });

  it.each([
    'validation_timed_out',
    'issuance_timed_out',
    'deployment_timed_out',
    'expired',
    'deleted',
  ])('fails a %s certificate with certificate_failed', (ssl) => {
    expect(mapCustomDomainStatus(cf('pending', ssl), 'ok')).toEqual({
      status: 'FAILED',
      reason: 'certificate_failed',
    });
    expect(mapCustomDomainStatus(cf('active', ssl), 'ok')).toEqual({
      status: 'FAILED',
      reason: 'certificate_failed',
    });
  });

  it('waits for the CNAME while the hostname is not active', () => {
    expect(mapCustomDomainStatus(cf('pending', 'pending_validation'), 'ok')).toEqual({
      status: 'PENDING_DNS',
      reason: 'cname_pending',
    });
    expect(mapCustomDomainStatus(cf('pending', null), 'absent')).toEqual({
      status: 'PENDING_DNS',
      reason: 'cname_pending',
    });
  });

  it('waits for the certificate once the hostname is active', () => {
    expect(mapCustomDomainStatus(cf('active', 'pending_validation'), 'ok')).toEqual({
      status: 'PENDING_CERT',
      reason: 'certificate_pending',
    });
    expect(mapCustomDomainStatus(cf('active', null), 'ok')).toEqual({
      status: 'PENDING_CERT',
      reason: 'certificate_pending',
    });
  });

  it('waits for the proof TXT when hostname and certificate are active', () => {
    expect(mapCustomDomainStatus(cf('active', 'active'), 'absent')).toEqual({
      status: 'PENDING_DNS',
      reason: 'proof_missing',
    });
  });

  it('is ACTIVE only with hostname, certificate and proof all in place', () => {
    expect(mapCustomDomainStatus(cf('active', 'active'), 'ok')).toEqual({
      status: 'ACTIVE',
      reason: null,
    });
  });

  it('never reads an Object prototype key as a failed status', () => {
    expect(mapCustomDomainStatus(cf('constructor', 'active'), 'ok')).toEqual({
      status: 'PENDING_DNS',
      reason: 'cname_pending',
    });
  });

  it('knows only its own reason codes', () => {
    expect(isCustomDomainReason('proof_missing')).toBe(true);
    expect(isCustomDomainReason('Cloudflare said no')).toBe(false);
    expect(isCustomDomainReason(null)).toBe(false);
  });
});
