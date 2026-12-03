import { CoopRegisterContent } from '@/components/coop-register-content';
import { PlatformHostsProvider } from '@/components/auth/platform-hosts-provider';

export default async function ChannelRegisterPage({
  params,
}: {
  params: Promise<{ locale: string; coopSlug: string; channelSlug: string }>;
}) {
  const { coopSlug, channelSlug } = await params;

  return (
    <PlatformHostsProvider>
      <CoopRegisterContent coopSlug={coopSlug} channelSlug={channelSlug} />
    </PlatformHostsProvider>
  );
}
