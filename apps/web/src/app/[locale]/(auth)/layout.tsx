import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-8">
        <PlatformHostsProvider>{children}</PlatformHostsProvider>
      </div>
    </div>
  );
}
