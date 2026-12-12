import type { ReactNode } from 'react';
import { CoopShell } from '@/components/site/site-shell';

/** Volunteer confirm and unsubscribe links from coop emails: Day/Night palette, no OpenCoop chrome. */
export default function VolunteerLinksLayout({ children }: { children: ReactNode }) {
  return <CoopShell>{children}</CoopShell>;
}
