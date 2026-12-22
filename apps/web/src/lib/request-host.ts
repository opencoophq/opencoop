import { headers } from 'next/headers';
import { classifyRequestHost } from '@opencoop/shared';
import { customDomainsEnabled, platformExtraHosts } from './tenant-host';

/**
 * True when this request came in on a coop host (custom domain or alias). The middleware
 * passes some global routes through on such a host (TENANT_PASSTHROUGH_SEGMENTS), and
 * those must not show OpenCoop branding. Same Host-header rule as the middleware.
 */
export async function isTenantRequest(): Promise<boolean> {
  if (!customDomainsEnabled()) return false;
  const host = (await headers()).get('host');
  return classifyRequestHost(host, platformExtraHosts()).kind === 'tenant';
}
