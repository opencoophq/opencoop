import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { classifyRequestHost } from '@opencoop/shared';
import { routing } from './i18n/routing';
import {
  customDomainsEnabled,
  isAllowedTenantTarget,
  isLegacySkippedPath,
  isTenantStaticPath,
  platformExtraHosts,
  resolveTenantHost,
  tenantNotFoundPage,
  tenantRewritePath,
  tenantUnavailablePage,
  type TenantErrorPage,
} from './lib/tenant-host';

const handleI18nRouting = createMiddleware(routing);
const LOCALES: readonly string[] = routing.locales;

function errorResponse({ body, init }: TenantErrorPage): NextResponse {
  return new NextResponse(body, init);
}

/** Today's behaviour: paths the old matcher skipped pass on, the rest is next-intl. */
function platformResponse(request: NextRequest): NextResponse {
  if (isLegacySkippedPath(request.nextUrl.pathname)) return NextResponse.next();
  return handleI18nRouting(request);
}

/**
 * Locale routing, plus host-to-coop routing for custom and alias hosts (CD-5).
 *
 * With CUSTOM_DOMAINS_ENABLED unset this is the next-intl middleware, and the
 * paths the old matcher skipped pass on untouched. Otherwise a tenant host is
 * resolved through the API and its paths are rewritten onto the existing
 * `/<locale>/<coopSlug>/...` routes. Every failure is closed: an unknown host
 * gets a 404 and a resolver failure a 503, never a default coop and never the
 * platform site.
 */
export default async function middleware(request: NextRequest): Promise<NextResponse> {
  if (!customDomainsEnabled()) return platformResponse(request);

  // Only the Host header. Cloudflare and Caddy forward the Host the edge routed
  // on (and Cloudflare for SaaS verified). X-Forwarded-Host is set by the client
  // unless a proxy overwrites it, so trusting it would let anyone pick a coop
  // or the platform. request.nextUrl.host is derived from the same headers by
  // Next and is not used for that reason.
  const hostClass = classifyRequestHost(request.headers.get('host'), platformExtraHosts());
  if (hostClass.kind === 'platform') return platformResponse(request);
  if (hostClass.kind === 'invalid') return errorResponse(tenantNotFoundPage());

  const result = await resolveTenantHost(hostClass.host, {
    apiUrl: process.env.API_URL,
    secret: process.env.HOST_RESOLVER_SECRET,
  });
  if (result.status === 'error') return errorResponse(tenantUnavailablePage());
  if (result.status === 'not-found') return errorResponse(tenantNotFoundPage());

  return tenantResponse(request, result.coopSlug);
}

/**
 * Routes one request on a resolved tenant host. Whatever next-intl answers is
 * checked before it is returned, because next-intl decodes the path again and
 * collapses `//` (`/%6e%6c/x`, `//nl/x` and `%252e%252e` all change meaning).
 * Only two answers pass: a redirect on the same host (the locale redirect; the
 * next request comes back here), or a rewrite on the same host into the
 * resolved coop or a passthrough route. Anything else, including next-intl
 * passing an undecodable path through, is a 404.
 */
function tenantResponse(request: NextRequest, coopSlug: string): NextResponse {
  const pathname = request.nextUrl.pathname;
  if (isTenantStaticPath(pathname, LOCALES)) return NextResponse.next();

  if (LOCALES.includes(pathname.split('/')[1] ?? '')) {
    // next-intl's documented composition: change the pathname, then let it
    // rewrite (it adds the locale request header and cookie).
    const target = tenantRewritePath(pathname, coopSlug, LOCALES);
    if (target) request.nextUrl.pathname = target;
  }
  const response = handleI18nRouting(request);
  // The alternate links would name the internal coop path.
  response.headers.delete('Link');

  const requestHost = new URL(request.url).host;
  const location = response.headers.get('location');
  if (location && response.status >= 300 && response.status < 400) {
    return new URL(location, request.url).host === requestHost
      ? response
      : errorResponse(tenantNotFoundPage());
  }
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (!rewrite) return errorResponse(tenantNotFoundPage());
  const landed = new URL(rewrite, request.url);
  if (landed.host !== requestHost || !isAllowedTenantTarget(landed.pathname, coopSlug, LOCALES)) {
    return errorResponse(tenantNotFoundPage());
  }
  return response;
}

// `/_next/` and `/_vercel/` stay outside: build assets, never a page. The
// trailing slash matters: `/_nextx/...` is an ordinary path and must enter.
// Everything else enters, so a tenant host can refuse dotted and encoded
// paths that the old matcher (`/((?!api|_next|_vercel|.*\\..*).*)`) let
// through unchecked.
export const config = {
  matcher: ['/((?!_next/|_vercel/).*)'],
};
