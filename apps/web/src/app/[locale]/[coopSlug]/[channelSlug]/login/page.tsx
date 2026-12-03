import { CoopLoginContent } from '@/components/auth/coop-login-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';

export default async function ChannelLoginPage({
  params,
}: {
  params: Promise<{ locale: string; coopSlug: string; channelSlug: string }>;
}) {
  const { coopSlug, channelSlug } = await params;

  return (
    <PlatformHostsProvider>
      <CoopLoginContent coopSlug={coopSlug} channelSlug={channelSlug} />
    </PlatformHostsProvider>
  );
}
