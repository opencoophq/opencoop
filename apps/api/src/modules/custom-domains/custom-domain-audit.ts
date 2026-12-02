/**
 * Audit-log entry type for custom domain and alias changes (epic #316, CD-3).
 *
 * Inert: nothing writes these entries yet. The lifecycle (#327) and the alias
 * (#328) log every change with this entity and one of these actions, through
 * AuditService.log. The proof token is a published TXT value, not a secret.
 */

export const CUSTOM_DOMAIN_AUDIT_ENTITY = 'CustomDomain';

export const CUSTOM_DOMAIN_AUDIT_ACTIONS = [
  'REGISTER', // a host is set on the coop
  'STATUS_CHANGE', // customDomainStatus moved, e.g. PENDING_DNS -> ACTIVE
  'REMOVE', // the host is cleared
  'ALIAS_ENABLE', // <slug>.opencoop.be switched on
  'ALIAS_DISABLE',
  'SLUG_RETIRE', // a rename kept the old slug as an alias
] as const;

export type CustomDomainAuditAction = (typeof CUSTOM_DOMAIN_AUDIT_ACTIONS)[number];

export interface CustomDomainAuditEntry {
  coopId: string;
  entity: typeof CUSTOM_DOMAIN_AUDIT_ENTITY;
  entityId: string;
  action: CustomDomainAuditAction;
  changes: { field: string; oldValue: unknown; newValue: unknown }[];
}

/** Builds an AuditService.log entry. The entity id is the coop id. */
export function customDomainAuditEntry(
  coopId: string,
  action: CustomDomainAuditAction,
  changes: CustomDomainAuditEntry['changes'],
): CustomDomainAuditEntry {
  return { coopId, entity: CUSTOM_DOMAIN_AUDIT_ENTITY, entityId: coopId, action, changes };
}
