'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/routing';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MfaVerifyStep } from '@/components/auth/mfa-verify-step';
import { usePlatformHosts } from '@/components/auth/platform-hosts-context';
import { saveSession } from '@/lib/sessions';
import { api } from '@/lib/api';
import { OAuthResult, useOAuthCallback } from '@/lib/use-oauth-callback';

export default function OAuthCallbackPage() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { mfaToken, failed } = useOAuthCallback({
    searchParams,
    host: typeof window === 'undefined' ? '' : window.location.host,
    platformHosts: usePlatformHosts(),
    storage: typeof window === 'undefined' ? undefined : window.sessionStorage,
    exchange: (code, verifier) =>
      api<OAuthResult>('/auth/oauth/relay/exchange', {
        method: 'POST',
        body: { code, verifier },
      }),
    onSession: (session) => {
      saveSession(session);
      router.push('/dashboard');
    },
    // Always call replaceState, even when the address bar is already clean: the first strip
    // can run before Next patches replaceState, and the repeat strip is what tells Next's
    // router the new URL, so it does not write `?relay=` back.
    stripQuery: () => window.history.replaceState(null, '', window.location.pathname),
  });
  const error = failed ? t('auth.loginError') : null;

  if (mfaToken) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">{t('mfa.verifyTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <MfaVerifyStep
            mfaToken={mfaToken}
            onSuccess={(result) => {
              saveSession({
                accessToken: result.accessToken,
                refreshToken: result.refreshToken,
                user: result.user,
              });
              router.push('/dashboard');
            }}
          />
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="w-full max-w-md">
        <CardContent className="text-center py-8">
          <p className="text-destructive">{error}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardContent className="text-center py-8">
        <div className="w-12 h-12 border-4 border-t-transparent border-primary rounded-full animate-spin mx-auto mb-4" />
        <p className="text-muted-foreground">{t('common.loading')}</p>
      </CardContent>
    </Card>
  );
}
