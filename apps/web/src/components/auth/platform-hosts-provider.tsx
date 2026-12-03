import { connection } from 'next/server';
import { platformExtraHosts } from '@/lib/tenant-host';
import { PlatformHostsContextProvider } from './platform-hosts-context';

/**
 * Hands the FRONTEND_URL host to the browser, so the OAuth buttons and /oauth-callback
 * classify the host the same way the middleware does (`platformExtraHosts()`).
 *
 * FRONTEND_URL is a server-only runtime env: acc and prod share one Docker image, so it
 * cannot be a NEXT_PUBLIC_* value baked in at build time. `connection()` makes this
 * render per request, so the value is read at runtime and never frozen into a static page.
 */
export async function PlatformHostsProvider({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <PlatformHostsContextProvider hosts={platformExtraHosts()}>
      {children}
    </PlatformHostsContextProvider>
  );
}
