import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { customDomainsEnabledFromEnv } from '../../common/urls/custom-domains-flag';
import { RelyingParty, RequestHostService } from '../hosts/request-host.service';

/**
 * Host-scoped sessions (CD-6, #326). The one module that decides what a session minted on
 * a coop host (custom domain or alias) may do. #350 (OAuth relay) reuses it.
 *
 * Model, all behind `CUSTOM_DOMAINS_ENABLED`:
 * - A request whose `Host` the resolver maps to a coop has a scope `{ coopId, host }`.
 *   Every other request (platform host, unknown host, flag off) has scope `null`.
 * - A session minted on a scoped request carries that scope: claims `scopeCoopId` and
 *   `scopeHost` on the access token (and on an MFA-pending token), and the columns
 *   `refresh_tokens.scopeCoopId` / `scopeHost` on the refresh token. Its `coopIds` and
 *   `coopPermissions` hold only the scope coop. A platform role is never minted into it:
 *   `assertNoPlatformRole` refuses the login instead.
 * - Every authenticated request must present a token whose scope equals the request's
 *   scope (`sameScope`). So a coop-host token works only on its own host, a platform token
 *   does not work on a coop host, and a refresh token cannot move between them.
 * - Flag off: no request has a scope, nothing is minted with one, and a token or refresh
 *   token that carries one is refused (fail closed).
 */

/** JWT claim names. Both are present together or both absent. */
export const HOST_SCOPE_CLAIMS = { coopId: 'scopeCoopId', host: 'scopeHost' } as const;

/** Error code for a platform role on a coop host. The web maps it to a translated text. */
export const PLATFORM_ROLE_ON_TENANT_HOST = 'PLATFORM_ROLE_ON_TENANT_HOST';
/** Error code for a host-scoped session on a route it may not use. */
export const HOST_SCOPED_SESSION_FORBIDDEN = 'HOST_SCOPED_SESSION_FORBIDDEN';

/** User roles that act across coops. Never allowed in a host-scoped session. */
export const PLATFORM_ROLES: readonly string[] = ['SYSTEM_ADMIN'];

export type HostSessionScope = {
  /** Id of the coop that owns `host`. */
  coopId: string;
  /** Normalised host (lower-case, no port), equal to the WebAuthn RP ID on that host. */
  host: string;
};

/** The request-side scope plus the coop's current slug, for route parameter checks. */
export type RequestHostScope = HostSessionScope & { coopSlug: string };

export type HostScopeClaims = { scopeCoopId?: unknown; scopeHost?: unknown };

/** `{ scopeCoopId, scopeHost }` for a scope, `{}` for null. Spread into a JWT payload. */
export function scopeClaims(
  scope: HostSessionScope | null | undefined,
): { scopeCoopId: string; scopeHost: string } | Record<string, never> {
  return scope ? { scopeCoopId: scope.coopId, scopeHost: scope.host } : {};
}

/**
 * Reads the scope from JWT claims or a refresh-token row. Returns null when both are
 * absent. Throws when only one is present or a value is not a non-empty string.
 */
export function scopeFromClaims(claims: HostScopeClaims): HostSessionScope | null {
  const { scopeCoopId: coopId, scopeHost: host } = claims;
  if ((coopId === undefined || coopId === null) && (host === undefined || host === null)) {
    return null;
  }
  if (typeof coopId !== 'string' || !coopId || typeof host !== 'string' || !host) {
    throw new UnauthorizedException('Malformed session scope');
  }
  return { coopId, host };
}

/** True when both are null, or both name the same coop and host. */
export function sameScope(
  a: HostSessionScope | null | undefined,
  b: HostSessionScope | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return a.coopId === b.coopId && a.host === b.host;
}

export function isPlatformRole(role: unknown): boolean {
  return typeof role === 'string' && PLATFORM_ROLES.includes(role);
}

/**
 * Refuses a platform role (SYSTEM_ADMIN) on a coop host. No-op when `scope` is null.
 * Call it before minting any session or passkey on a scoped request.
 */
export function assertNoPlatformRole(
  user: { role?: unknown },
  scope: HostSessionScope | null | undefined,
): void {
  if (!scope || !isPlatformRole(user.role)) return;
  throw new ForbiddenException({
    statusCode: 403,
    code: PLATFORM_ROLE_ON_TENANT_HOST,
    message:
      'Platform administrators sign in on the platform host (opencoop.be or opencoop.eu), not on a cooperative site.',
  });
}

/** The 403 for a host-scoped session on a route outside its coop. */
export function hostScopedSessionForbidden(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: HOST_SCOPED_SESSION_FORBIDDEN,
    message: 'This session belongs to one cooperative site and cannot be used here.',
  });
}

/** Keeps only the scope coop in `coopIds` / `coopPermissions`. Identity when scope is null. */
export function restrictCoopClaims<T extends { coopIds?: string[]; coopPermissions?: object }>(
  claims: T,
  scope: HostSessionScope | null | undefined,
): T {
  if (!scope) return claims;
  const coopIds = (claims.coopIds ?? []).filter((id) => id === scope.coopId);
  const all = (claims.coopPermissions ?? {}) as Record<string, unknown>;
  const coopPermissions =
    scope.coopId in all ? { [scope.coopId]: all[scope.coopId] } : ({} as Record<string, unknown>);
  const { coopIds: _ids, coopPermissions: _perms, ...rest } = claims;
  return {
    ...rest,
    ...(coopIds.length > 0 && { coopIds }),
    ...(Object.keys(coopPermissions).length > 0 && { coopPermissions }),
  } as T;
}

@Injectable()
export class HostSessionScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requestHost: RequestHostService,
  ) {}

  /**
   * The scope of a request with `Host: host`, or null (flag off, platform host, a host no
   * coop owns). Pass the `Host` header only (`requestHostHeader(req)`).
   */
  async forRequestHost(host: string | undefined): Promise<RequestHostScope | null> {
    if (!customDomainsEnabledFromEnv()) return null;
    return this.forRelyingParty(await this.requestHost.relyingParty(host));
  }

  /** Same as `forRequestHost` for an RP already resolved (WebAuthn). */
  async forRelyingParty(rp: RelyingParty): Promise<RequestHostScope | null> {
    if (rp.scope !== 'tenant') return null;
    const coop = await this.prisma.coop.findUnique({
      where: { slug: rp.coopSlug },
      select: { id: true, slug: true },
    });
    // The resolver just mapped the host; a missing row means the coop went away since.
    if (!coop) throw new UnauthorizedException('Unknown cooperative site');
    return { coopId: coop.id, host: rp.rpId, coopSlug: coop.slug };
  }

  /**
   * True when the user may use passkeys on the coop's host: a coop admin of it, or the
   * user (or guardian) of an ACTIVE shareholder of it who is not recorded as deceased.
   */
  async isCoopMember(userId: string, coopId: string): Promise<boolean> {
    const [admin, shareholder] = await Promise.all([
      this.prisma.coopAdmin.findUnique({
        where: { userId_coopId: { userId, coopId } },
        select: { id: true },
      }),
      this.prisma.shareholder.findFirst({
        where: {
          coopId,
          status: 'ACTIVE',
          deceasedAt: null,
          OR: [{ userId }, { registeredByUserId: userId }],
        },
        select: { id: true },
      }),
    ]);
    return Boolean(admin || shareholder);
  }

  /**
   * Request checks for an authenticated token, run by JwtStrategy for every JWT route.
   * Throws when the token's scope differs from the request's scope, or when a scoped
   * token names another coop in the route (`:coopId`, `:slug`, `:coopSlug`,
   * `:shareholderId`) or calls a `/system` route.
   */
  async assertTokenFitsRequest(
    tokenScope: HostSessionScope | null,
    req: {
      headers: { host?: string };
      params?: Record<string, string | string[] | undefined>;
      path?: string;
    },
  ): Promise<void> {
    if (!customDomainsEnabledFromEnv()) {
      if (tokenScope) throw new UnauthorizedException('Session scope not accepted');
      return;
    }
    const requestScope = await this.forRequestHost(
      typeof req.headers.host === 'string' ? req.headers.host : undefined,
    );
    if (!sameScope(tokenScope, requestScope)) {
      throw new UnauthorizedException('Session does not belong to this site');
    }
    if (!tokenScope || !requestScope) return;

    const path = req.path ?? '';
    if (path === '/system' || path.startsWith('/system/')) throw hostScopedSessionForbidden();

    const params = req.params ?? {};
    const coopId = params.coopId;
    if (coopId !== undefined && coopId !== requestScope.coopId) throw hostScopedSessionForbidden();
    for (const key of ['slug', 'coopSlug'] as const) {
      const value = params[key];
      if (value !== undefined && value !== requestScope.coopSlug) {
        throw hostScopedSessionForbidden();
      }
    }
    const shareholderId = params.shareholderId;
    if (shareholderId !== undefined) {
      if (typeof shareholderId !== 'string') throw hostScopedSessionForbidden();
      const row = await this.prisma.shareholder.findUnique({
        where: { id: shareholderId },
        select: { coopId: true },
      });
      if (!row || row.coopId !== requestScope.coopId) throw hostScopedSessionForbidden();
    }
  }
}
