import { CoopLoginContent } from '@/components/auth/coop-login-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';
import { CoopShell } from '@/components/site/site-shell';

export default function DemoLoginPage() {
  return (
    <CoopShell>
      <PlatformHostsProvider>
        <CoopLoginContent coopSlug="demo" channelSlug="default" />
      </PlatformHostsProvider>
    </CoopShell>
  );
}
