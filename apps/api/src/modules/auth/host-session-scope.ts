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

/**
 * Error code for a platform role on a coop host. A stable code so the web can show a
 * translated text; the web does not map it yet and shows the English message.
 */
export const PLATFORM_ROLE_ON_TENANT_HOST = 'PLATFORM_ROLE_ON_TENANT_HOST';
/** Error code for a host-scoped session on a route it may not use. */
export const HOST_SCOPED_SESSION_FORBIDDEN = 'HOST_SCOPED_SESSION_FORBIDDEN';

/** User roles that act across coops. Never allowed in a host-scoped session. */
export const PLATFORM_ROLES: readonly string[] = ['SYSTEM_ADMIN'];

/** Error code for an account-credential or identity change from a coop-host session. */
export const ACCOUNT_CHANGE_ON_PLATFORM_ONLY = 'ACCOUNT_CHANGE_ON_PLATFORM_ONLY';

/**
 * The authenticated `/auth` routes a host-scoped session may call (`METHOD /path` of the
 * registered route). Every other authenticated `/auth` route is refused: change password,
 * MFA setup / enable / disable / recovery codes, listing, renaming and deleting passkeys,
 * accepting a coop invitation, and any `/auth` route added later until it is listed here.
 * Passkey registration stays allowed: it creates a passkey bound to this coop host only.
 */
export const SCOPED_SESSION_AUTH_ROUTES: readonly string[] = [
  'GET /auth/me',
  'PUT /auth/me', // name and language only; no e-mail
  'POST /auth/logout', // revokes every session; never mints
  'POST /auth/resend-verification',
  'GET /auth/mfa/status',
  'POST /auth/webauthn/register-options', // passkey bound to this coop host
  'POST /auth/webauthn/register-verify',
];

/**
 * Routes outside `/auth` that create or change a credential or a login identity usable
 * outside this coop host. Refused for a host-scoped session.
 */
export const SCOPED_SESSION_DENIED_ROUTES: readonly string[] = [
  'POST /admin/coops/:coopId/api-keys', // API key: works on the API and MCP hosts
  'DELETE /admin/coops/:coopId/api-keys/:id',
  'POST /admin/coops/:coopId/api-key/regenerate', // coop external API key
  'PATCH /admin/coops/:coopId/team/:adminId/user', // team member login e-mail and name
];

type RouteRequest = { method?: string; route?: { path?: unknown }; path?: string };

/**
 * `METHOD /path` for a request: the registered route path (`req.route.path`) when there
 * is one, else the request path; lower-cased and without a trailing slash, so case and
 * trailing slashes (which Express routing ignores) cannot dodge a check.
 */
export function scopedRouteKey(req: RouteRequest): string {
  const raw = typeof req.route?.path === 'string' ? req.route.path : (req.path ?? '');
  const path = raw.toLowerCase().replace(/\/+$/, '') || '/';
  return `${(req.method ?? '').toUpperCase()} ${path}`;
}

/** `METHOD /a/:x/b` -> a regex that matches that key and the same path with values. */
function routePattern(route: string): RegExp {
  const escaped = route
    .toLowerCase()
    .split('/')
    .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${escaped}$`, 'i');
}

const AUTH_ALLOWED = SCOPED_SESSION_AUTH_ROUTES.map(routePattern);
const DENIED = SCOPED_SESSION_DENIED_ROUTES.map(routePattern);

/**
 * Why a host-scoped session may not call this route, or null when the path allows it:
 * `'system'` for `/system/*`, `'account'` for an account-credential or identity route.
 * Coop parameters are checked separately.
 */
export function scopedSessionRouteRefusal(req: RouteRequest): 'system' | 'account' | null {
  const key = scopedRouteKey(req);
  const path = key.slice(key.indexOf(' ') + 1);
  if (path === '/system' || path.startsWith('/system/')) return 'system';
  if (path === '/auth' || path.startsWith('/auth/')) {
    return AUTH_ALLOWED.some((re) => re.test(key)) ? null : 'account';
  }
  return DENIED.some((re) => re.test(key)) ? 'account' : null;
}

/** The 403 for an account-credential or identity change from a coop-host session. */
export function accountChangeOnPlatformOnly(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: ACCOUNT_CHANGE_ON_PLATFORM_ONLY,
    message:
      'Change your password, two-step verification, passkeys, e-mail or API keys on opencoop.be or opencoop.eu, not on a cooperative site.',
  });
}

/** Error code for onboarding (sign-up of a new coop) on a coop host. */
export const ONBOARDING_ON_PLATFORM_ONLY = 'ONBOARDING_ON_PLATFORM_ONLY';

/**
 * The 403 for `POST /auth/onboarding` on a coop host. Onboarding creates a new coop, so
 * neither scope fits its session: the request host belongs to another coop, and the new
 * coop has no host yet. Sign-up happens on the platform host only.
 */
export function onboardingOnPlatformOnly(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: ONBOARDING_ON_PLATFORM_ONLY,
    message: 'Create a new cooperative on opencoop.be or opencoop.eu, not on a cooperative site.',
  });
}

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
   * `:shareholderId`), calls a `/system` route, or calls an account-credential or
   * identity route (`scopedSessionRouteRefusal`).
   */
  async assertTokenFitsRequest(
    tokenScope: HostSessionScope | null,
    req: {
      headers: { host?: string };
      params?: Record<string, string | string[] | undefined>;
      path?: string;
      method?: string;
      route?: { path?: unknown };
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

    const refusal = scopedSessionRouteRefusal(req);
    if (refusal === 'account') throw accountChangeOnPlatformOnly();
    if (refusal === 'system') throw hostScopedSessionForbidden();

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
