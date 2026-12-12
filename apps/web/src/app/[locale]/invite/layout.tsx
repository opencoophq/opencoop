import type { ReactNode } from 'react';
import { FocusShell } from '@/components/site/site-shell';

export default function InviteLayout({ children }: { children: ReactNode }) {
  return <FocusShell>{children}</FocusShell>;
}
