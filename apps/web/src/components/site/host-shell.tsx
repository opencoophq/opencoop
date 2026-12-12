import type { ReactNode } from 'react';
import { isTenantRequest } from '@/lib/request-host';
import { CoopShell, FocusShell } from './site-shell';

/**
 * FocusShell on the platform host; the white-label CoopShell when a coop host passes this
 * route through (password recovery, invitations), so a coop's members never see
 * OpenCoop branding there.
 */
export async function HostShell({ children }: { children: ReactNode }) {
  if (await isTenantRequest()) {
    return (
      <CoopShell>
        <main id="main" className="focus-main min-h-screen py-16">
          {children}
        </main>
      </CoopShell>
    );
  }
  return <FocusShell>{children}</FocusShell>;
}
