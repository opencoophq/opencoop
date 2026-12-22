import { customDomainAuditEntry, CUSTOM_DOMAIN_AUDIT_ENTITY } from './custom-domain-audit';

describe('customDomainAuditEntry', () => {
  it('builds an AuditService.log entry keyed on the coop', () => {
    const changes = [{ field: 'customDomain', oldValue: null, newValue: 'leden.bronsgroen.be' }];
    expect(customDomainAuditEntry('coop-1', 'REGISTER', changes)).toEqual({
      coopId: 'coop-1',
      entity: CUSTOM_DOMAIN_AUDIT_ENTITY,
      entityId: 'coop-1',
      action: 'REGISTER',
      changes,
    });
    expect(CUSTOM_DOMAIN_AUDIT_ENTITY).toBe('CustomDomain');
  });
});
