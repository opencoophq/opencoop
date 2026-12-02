/**
 * Maps a Cloudflare custom hostname and OpenCoop's DNS proof to the stored
 * status (CD-9, #327). Pure. Only these reason codes are stored, never raw
 * Cloudflare text.
 */
import type { CustomHostname } from './cloudflare-saas.types';

export type CustomDomainStatusValue = 'NONE' | 'PENDING_DNS' | 'PENDING_CERT' | 'ACTIVE' | 'FAILED';

export const CUSTOM_DOMAIN_REASONS = [
  'cname_pending',
  'certificate_pending',
  'proof_missing',
  'certificate_failed',
  'hostname_blocked',
  'hostname_moved',
  'hostname_deleted',
] as const;

export type CustomDomainReason = (typeof CUSTOM_DOMAIN_REASONS)[number];

export function isCustomDomainReason(value: unknown): value is CustomDomainReason {
  return (CUSTOM_DOMAIN_REASONS as readonly unknown[]).includes(value);
}

// A Map, so a status such as 'constructor' never reads an Object prototype key.
const FAILED_HOSTNAME = new Map<string, CustomDomainReason>([
  ['blocked', 'hostname_blocked'],
  ['moved', 'hostname_moved'],
  ['deleted', 'hostname_deleted'],
  ['pending_deletion', 'hostname_deleted'],
]);

const FAILED_SSL = new Set([
  'validation_timed_out',
  'issuance_timed_out',
  'deployment_timed_out',
  'expired',
  'deleted',
]);

export interface CustomDomainOutcome {
  status: Exclude<CustomDomainStatusValue, 'NONE'>;
  reason: CustomDomainReason | null;
}

export function mapCustomDomainStatus(
  cf: Pick<CustomHostname, 'status' | 'ssl'>,
  proof: 'ok' | 'absent',
): CustomDomainOutcome {
  const failed = FAILED_HOSTNAME.get(cf.status);
  if (failed) return { status: 'FAILED', reason: failed };
  const ssl = cf.ssl?.status ?? null;
  if (ssl !== null && FAILED_SSL.has(ssl)) {
    return { status: 'FAILED', reason: 'certificate_failed' };
  }
  if (cf.status !== 'active') return { status: 'PENDING_DNS', reason: 'cname_pending' };
  if (ssl !== 'active') return { status: 'PENDING_CERT', reason: 'certificate_pending' };
  if (proof !== 'ok') return { status: 'PENDING_DNS', reason: 'proof_missing' };
  return { status: 'ACTIVE', reason: null };
}
