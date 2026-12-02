import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { classifyRequestHost } from '@opencoop/shared';
import { routing } from './i18n/routing';
import {
  customDomainsEnabled,
  isAllowedTenantTarget,
  platformExtraHosts,
  resolveTenantHost,
  tenantNotFoundPage,
  tenantRewritePath,
  tenantUnavailablePage,
  type TenantErrorPage,
} from './lib/tenant-host';

const handleI18nRouting = createMiddleware(routing);

function errorResponse({ body, init }: TenantErrorPage): NextResponse {
  return new NextResponse(body, init);
}

/**
 * Locale routing, plus host-to-coop routing for custom and alias hosts (CD-5).
 *
 * With CUSTOM_DOMAINS_ENABLED unset this is exactly the next-intl middleware.
 * Otherwise a tenant host is resolved through the API and its paths are
 * rewritten onto the existing `/<locale>/<coopSlug>/...` routes. Every failure
 * is closed: an unknown host gets a 404 and a resolver failure a 503, never a
 * default coop and never the platform site.
 */
export default async function middleware(request: NextRequest): Promise<NextResponse> {
  if (!customDomainsEnabled()) return handleI18nRouting(request);

  // Only the Host header. Cloudflare and Caddy forward the Host the edge routed
  // on (and Cloudflare for SaaS verified). X-Forwarded-Host is set by the client
  // unless a proxy overwrites it, so trusting it would let anyone pick a coop
  // or the platform. request.nextUrl.host is derived from the same headers by
  // Next and is not used for that reason.
  const hostClass = classifyRequestHost(request.headers.get('host'), platformExtraHosts());
  if (hostClass.kind === 'platform') return handleI18nRouting(request);
  if (hostClass.kind === 'invalid') return errorResponse(tenantNotFoundPage());

  const result = await resolveTenantHost(hostClass.host, {
    apiUrl: process.env.API_URL,
    secret: process.env.HOST_RESOLVER_SECRET,
  });
  if (result.status === 'error') return errorResponse(tenantUnavailablePage());
  if (result.status === 'not-found') return errorResponse(tenantNotFoundPage());

  const locales: readonly string[] = routing.locales;
  const firstSegment = request.nextUrl.pathname.split('/')[1] ?? '';
  // No exact locale prefix: next-intl redirects to `/<locale><path>` on this
  // same host. The next request comes back here with the prefix.
  if (!locales.includes(firstSegment)) return handleI18nRouting(request);

  // next-intl's documented composition: change the pathname, then let it
  // rewrite (it adds the locale request header and cookie).
  const target = tenantRewritePath(request.nextUrl.pathname, result.coopSlug, locales);
  if (target) request.nextUrl.pathname = target;
  const response = handleI18nRouting(request);
  // The alternate links would name the internal coop path.
  response.headers.delete('Link');

  // With an exact locale prefix next-intl always rewrites. It decodes the path
  // once more first, so `%252e%252e` can turn into a `..` segment that the URL
  // parser then removes. Check where the rewrite really lands. No rewrite at all
  // (next-intl passes an undecodable path straight through) is refused too.
  const rewrite = response.headers.get('x-middleware-rewrite');
  if (!rewrite) return errorResponse(tenantNotFoundPage());
  const landed = new URL(rewrite, request.url);
  if (
    landed.host !== new URL(request.url).host ||
    !isAllowedTenantTarget(landed.pathname, result.coopSlug, locales)
  ) {
    return errorResponse(tenantNotFoundPage());
  }
  return response;
}

export const config = {
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)'],
};
