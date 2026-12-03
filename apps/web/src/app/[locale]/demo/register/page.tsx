import { CoopRegisterContent } from '@/components/coop-register-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';

export default function DemoRegisterPage() {
  return (
    <PlatformHostsProvider>
      <CoopRegisterContent coopSlug="demo" channelSlug="default" />
    </PlatformHostsProvider>
  );
}
