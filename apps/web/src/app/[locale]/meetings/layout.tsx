import type { ReactNode } from 'react';
import { CoopShell } from '@/components/site/site-shell';

/**
 * Public meetings layout: Day/Night palette and switch, no auth, no dashboard chrome.
 * Used by /meetings/rsvp/[token] (magic-link RSVP) and /meetings/kiosk/[token]
 * (kiosk self-check-in). Both routes authenticate via tokens carried in the URL,
 * not via JWT.
 */
export default function MeetingsLayout({ children }: { children: ReactNode }) {
  return <CoopShell>{children}</CoopShell>;
}
