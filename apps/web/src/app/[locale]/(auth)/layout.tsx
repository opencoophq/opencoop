import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';
import { FocusShell } from '@/components/site/site-shell';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <FocusShell>
      <div className="mx-auto w-full max-w-md space-y-8">
        <PlatformHostsProvider>{children}</PlatformHostsProvider>
      </div>
    </FocusShell>
  );
}
