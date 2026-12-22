import { CoopRegisterContent } from '@/components/coop-register-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';
import { CoopShell } from '@/components/site/site-shell';

export default function DemoRegisterPage() {
  return (
    <CoopShell>
      <PlatformHostsProvider>
        <CoopRegisterContent coopSlug="demo" channelSlug="default" />
      </PlatformHostsProvider>
    </CoopShell>
  );
}
