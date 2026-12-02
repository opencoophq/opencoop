/**
 * Validation for a coop's custom host (epic #316, CD-3).
 *
 * Inert: nothing calls this in request handling yet. The lifecycle (#327)
 * calls validateCustomDomain before it writes Coop.customDomain.
 *
 * A custom host must be a subdomain the coop owns, such as leden.bronsgroen.be.
 * An apex domain cannot carry the CNAME that points to the coop's alias, and a
 * public suffix, an IP address or an OpenCoop host is never the coop's own.
 *
 * Not checked here: a customer zone that already has its own wildcard site in
 * Caddy on the same server (e.g. `*.<their zone>`) catches the custom host before
 * OpenCoop does. That is fixed in the Caddyfile, not here (design doc 3.4, point 9).
 */

import { isIP } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { parse } from 'tldts';
import { PLATFORM_DOMAINS as PLATFORM_DOMAIN_BY_ZONE } from '@opencoop/shared';
import { normalizeDomain } from '../email/sender-domain';

/** Hosts OpenCoop runs on. A custom host is never one of these or under one. */
const PLATFORM_DOMAINS = Object.values(PLATFORM_DOMAIN_BY_ZONE);

/** DNS limit for a full name, without the trailing dot. */
const MAX_HOST_LENGTH = 253;

export type CustomDomainRejection =
  | 'invalid'
  | 'ip_address'
  | 'platform_domain'
  | 'public_suffix'
  | 'apex_domain'
  | 'taken';

export type CustomDomainCheck =
  | { ok: true; host: string }
  | { ok: false; reason: CustomDomainRejection };

function isUnderPlatformDomain(host: string): boolean {
  return PLATFORM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Checks the shape of a custom host, without the database.
 * Returns the host lower-cased and in ASCII (punycode), as it is stored.
 */
export function checkCustomDomainShape(input: string | null | undefined): CustomDomainCheck {
  if (typeof input !== 'string') return { ok: false, reason: 'invalid' };
  const raw = input.trim().toLowerCase().replace(/\.$/, '');
  if (!raw || raw.length > MAX_HOST_LENGTH) return { ok: false, reason: 'invalid' };

  const unbracketed = raw.replace(/^\[(.*)\]$/, '$1');
  if (isIP(unbracketed)) return { ok: false, reason: 'ip_address' };

  // Same syntax rules as the sender domain: no scheme, path, port or user part.
  const host = normalizeDomain(raw);
  if (!host) {
    // normalizeDomain also refuses OpenCoop hosts; name that case precisely.
    return { ok: false, reason: isUnderPlatformDomain(raw) ? 'platform_domain' : 'invalid' };
  }
  if (isUnderPlatformDomain(host)) return { ok: false, reason: 'platform_domain' };
  // Punycode can make the ASCII form longer than the input.
  if (host.length > MAX_HOST_LENGTH) return { ok: false, reason: 'invalid' };

  // Private suffixes (github.io, herokuapp.com, ...) count as public suffixes,
  // so coop.github.io is an apex and only a name below it passes. The DNS
  // proof TXT record (#327) still decides whether the coop controls the host.
  const parsed = parse(host, { allowPrivateDomains: true });
  if (!parsed.domain || !parsed.publicSuffix || parsed.isIp) {
    return { ok: false, reason: 'public_suffix' };
  }
  if (host === parsed.publicSuffix) return { ok: false, reason: 'public_suffix' };
  if (!parsed.isIcann && !parsed.isPrivate) return { ok: false, reason: 'invalid' };
  if (host === parsed.domain) return { ok: false, reason: 'apex_domain' };

  return { ok: true, host };
}

/**
 * Full check: the shape, then that no other coop has claimed the host.
 * The unique index on coops.customDomain still decides a race between two writes.
 */
export async function validateCustomDomain(
  db: Pick<PrismaClient, 'coop'>,
  coopId: string,
  input: string | null | undefined,
): Promise<CustomDomainCheck> {
  const shape = checkCustomDomainShape(input);
  if (!shape.ok) return shape;

  const owner = await db.coop.findUnique({
    where: { customDomain: shape.host },
    select: { id: true },
  });
  if (owner && owner.id !== coopId) return { ok: false, reason: 'taken' };

  return shape;
}
