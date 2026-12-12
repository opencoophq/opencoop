import type { ReactNode } from 'react';
import { HostShell } from '@/components/site/host-shell';

export default function InviteLayout({ children }: { children: ReactNode }) {
  return <HostShell>{children}</HostShell>;
}
