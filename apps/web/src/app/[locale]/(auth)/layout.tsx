import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';
import { HostShell } from '@/components/site/host-shell';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <HostShell>
      <div className="mx-auto w-full max-w-md space-y-8">
        <PlatformHostsProvider>{children}</PlatformHostsProvider>
      </div>
    </HostShell>
  );
}
