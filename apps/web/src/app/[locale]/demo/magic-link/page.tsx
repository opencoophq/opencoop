'use client';

import { CoopMagicLinkContent } from '@/components/auth/coop-magic-link-content';
import { CoopShell } from '@/components/site/site-shell';

export default function DemoMagicLinkPage() {
  return (
    <CoopShell>
      <CoopMagicLinkContent coopSlug="demo" channelSlug="default" />
    </CoopShell>
  );
}
