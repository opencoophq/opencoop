'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/routing';
import { useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MfaVerifyStep } from '@/components/auth/mfa-verify-step';
import { saveSession } from '@/lib/sessions';
import { api } from '@/lib/api';
import { takeRelayVerifier } from '@/lib/oauth-relay';

type OAuthResult = {
  accessToken?: string;
  refreshToken?: string;
  user?: Parameters<typeof saveSession>[0]['user'];
  requiresMfa?: boolean;
  mfaToken?: string;
};

export default function OAuthCallbackPage() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const mfaTokenParam = searchParams.get('mfaToken');
    const dataParam = searchParams.get('data');
    const relayCode = searchParams.get('relay');

    // Relayed login on a coop host (CD-7): redeem the one-time code with the verifier
    // this tab stored when the login started. Drop the code from the address bar first.
    if (relayCode) {
      window.history.replaceState(null, '', window.location.pathname);
      const verifier = takeRelayVerifier(window.sessionStorage);
      if (!verifier) {
        setError(t('auth.loginError'));
        return;
      }
      let cancelled = false;
      api<OAuthResult>('/auth/oauth/relay/exchange', {
        method: 'POST',
        body: { code: relayCode, verifier },
      })
        .then((result) => {
          if (cancelled) return;
          if (result?.requiresMfa && result.mfaToken) {
            setMfaToken(result.mfaToken);
            return;
          }
          if (result?.accessToken && result.user) {
            saveSession({
              accessToken: result.accessToken,
              refreshToken: result.refreshToken,
              user: result.user,
            });
            router.push('/dashboard');
            return;
          }
          setError(t('auth.loginError'));
        })
        .catch(() => {
          if (!cancelled) setError(t('auth.loginError'));
        });
      return () => {
        cancelled = true;
      };
    }

    if (mfaTokenParam) {
      setMfaToken(mfaTokenParam);
      return;
    }

    if (dataParam) {
      try {
        const result = JSON.parse(decodeURIComponent(dataParam));
        if (result.accessToken && result.user) {
          saveSession({
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            user: result.user,
          });
          router.push('/dashboard');
          return;
        }
        setError(t('auth.loginError'));
      } catch {
        setError(t('auth.loginError'));
      }
    } else {
      setError(t('auth.loginError'));
    }
  }, [searchParams, router, t]);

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
