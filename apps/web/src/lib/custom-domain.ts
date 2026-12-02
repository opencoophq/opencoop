/** GET/PUT/POST check/DELETE /admin/coops/:coopId/custom-domain (CD-9). */
export type CustomDomainStatus = 'NONE' | 'PENDING_DNS' | 'PENDING_CERT' | 'ACTIVE' | 'FAILED';

export type CustomDomainReason =
  | 'cname_pending'
  | 'proof_missing'
  | 'certificate_pending'
  | 'certificate_failed'
  | 'hostname_blocked'
  | 'hostname_moved'
  | 'hostname_deleted';

export interface CustomDomainView {
  host: string | null;
  status: CustomDomainStatus;
  reason: CustomDomainReason | null;
  checkedAt: string | null;
  releaseAt: string | null;
  cnameTarget: string;
  proofTxt: { name: string; value: string } | null;
  aliasEnabled: boolean;
  eligible: boolean;
}

export type CustomDomainBadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';

export function customDomainBadgeVariant(status: CustomDomainStatus): CustomDomainBadgeVariant {
  switch (status) {
    case 'ACTIVE':
      return 'default';
    case 'FAILED':
      return 'destructive';
    case 'PENDING_DNS':
    case 'PENDING_CERT':
      return 'secondary';
    default:
      return 'outline';
  }
}

const REASON_KEYS: Record<CustomDomainReason, string> = {
  cname_pending: 'reason.cname_pending',
  proof_missing: 'reason.proof_missing',
  certificate_pending: 'reason.certificate_pending',
  certificate_failed: 'reason.certificate_failed',
  hostname_blocked: 'reason.hostname_blocked',
  hostname_moved: 'reason.hostname_moved',
  hostname_deleted: 'reason.hostname_deleted',
};

/** i18n key (under `admin.settings.customDomain`) for a reason code, or null. */
export function customDomainReasonKey(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return Object.prototype.hasOwnProperty.call(REASON_KEYS, reason)
    ? REASON_KEYS[reason as CustomDomainReason]
    : null;
}

const ERROR_KEYS: Record<string, string> = {
  PRO_REQUIRED: 'errors.PRO_REQUIRED',
  ALIAS_REQUIRED: 'errors.ALIAS_REQUIRED',
  REMOVE_FIRST: 'errors.REMOVE_FIRST',
  DOMAIN_UNAVAILABLE: 'errors.DOMAIN_UNAVAILABLE',
  CONCURRENT_UPDATE: 'errors.CONCURRENT_UPDATE',
  CUSTOM_DOMAINS_UNAVAILABLE: 'errors.CUSTOM_DOMAINS_UNAVAILABLE',
  SUBSCRIPTION_REQUIRED: 'errors.SUBSCRIPTION_REQUIRED',
};

const INVALID_REASONS = [
  'invalid',
  'ip_address',
  'platform_domain',
  'public_suffix',
  'apex_domain',
];

/** i18n key (under `admin.settings.customDomain`) for an API error. Never throws. */
export function customDomainErrorKey(err: unknown): string {
  const { code, reason } = (err ?? {}) as { code?: unknown; reason?: unknown };
  if (code === 'INVALID_DOMAIN') {
    return typeof reason === 'string' && INVALID_REASONS.includes(reason)
      ? `errors.INVALID_DOMAIN.${reason}`
      : 'errors.INVALID_DOMAIN.invalid';
  }
  if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_KEYS, code)) {
    return ERROR_KEYS[code];
  }
  return 'errors.generic';
}
