'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api } from '@/lib/api';
import { useOAuthConfirm } from '@/lib/use-oauth-confirm';

/**
 * Platform-host confirmation for a Google or Apple login that started on a coop host
 * (CD-7). The coop host is shown so the user can see where the login goes.
 */
export default function OAuthConfirmPage() {
  const t = useTranslations('oauth');
  const searchParams = useSearchParams();
  const { status, info, armed, onConfirm, onCancel } = useOAuthConfirm({
    searchParams,
    describe: (ticket) =>
      api<{ host: string; email: string }>('/auth/oauth/relay/ticket', {
        method: 'POST',
        body: { ticket },
      }),
    confirm: (ticket) =>
      api<{ redirectUrl: string }>('/auth/oauth/relay/confirm', {
        method: 'POST',
        body: { ticket },
      }),
    cancel: (ticket) => api('/auth/oauth/relay/cancel', { method: 'POST', body: { ticket } }),
    navigate: (url) => window.location.assign(url),
    stripQuery: () => window.history.replaceState(null, '', window.location.pathname),
  });

  if (
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'missingEmail' ||
    status === 'platformRole'
  ) {
    const message =
      status === 'cancelled'
        ? t('confirmCancelled')
        : status === 'missingEmail'
          ? t('confirmMissingEmail')
          : status === 'platformRole'
            ? t('confirmPlatformRole')
            : t('confirmInvalid');
    return (
      <Card className="w-full max-w-md">
        <CardContent className="text-center py-8">
          <p
            role={status === 'cancelled' ? undefined : 'alert'}
            className={status === 'cancelled' ? 'text-muted-foreground' : 'text-destructive'}
          >
            {message}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (status === 'loading' || !info) {
    return (
      <Card className="w-full max-w-md">
        <CardContent className="text-center py-8">
          <div className="w-12 h-12 border-4 border-t-transparent border-primary rounded-full animate-spin mx-auto" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="text-center">
        <CardTitle className="text-2xl">{t('confirmTitle', { host: info.host })}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-center">{t('confirmBody', { host: info.host, email: info.email })}</p>
        <p className="text-center text-sm">{t('confirmScope', { host: info.host })}</p>
        <p className="text-center text-sm text-muted-foreground">
          {t('confirmHint', { host: info.host })}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={onCancel}
            disabled={status === 'working'}
          >
            {t('confirmCancel')}
          </Button>
          <Button className="flex-1" onClick={onConfirm} disabled={!armed || status === 'working'}>
            {t('confirmContinue')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
