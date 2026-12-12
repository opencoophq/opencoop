import type { ReactNode } from 'react';
import { CoopShell } from '@/components/site/site-shell';

/** Shareholders open this from an email: Day/Night palette, no OpenCoop chrome. */
export default function EmancipateLayout({ children }: { children: ReactNode }) {
  return <CoopShell>{children}</CoopShell>;
}
