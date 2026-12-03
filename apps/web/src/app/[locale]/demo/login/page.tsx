import { CoopLoginContent } from '@/components/auth/coop-login-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';

export default function DemoLoginPage() {
  return (
    <PlatformHostsProvider>
      <CoopLoginContent coopSlug="demo" channelSlug="default" />
    </PlatformHostsProvider>
  );
}
