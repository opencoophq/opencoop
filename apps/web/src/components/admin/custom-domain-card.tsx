'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLocale } from '@/contexts/locale-context';
import { api } from '@/lib/api';
import {
  customDomainBadgeVariant,
  customDomainErrorKey,
  customDomainReasonKey,
  type CustomDomainView,
} from '@/lib/custom-domain';

/**
 * Custom domain for the coop (Professional). Its own endpoints, not the
 * settings form. Render it with `key={coopId}` so a coop switch starts empty.
 * Renders nothing while the feature is off (the API answers 404).
 */
export function CustomDomainCard({ coopId }: { coopId: string }) {
  const t = useTranslations('admin.settings.customDomain');
  const { locale } = useLocale();
  const [view, setView] = useState<CustomDomainView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = `/admin/coops/${coopId}/custom-domain`;

  useEffect(() => {
    let cancelled = false;
    api<CustomDomainView>(base)
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch((err) => {
        if (cancelled) return;
        if ((err as { status?: number }).status === 404) setHidden(true);
        else setError(t('loadError'));
      });
    return () => {
      cancelled = true;
    };
  }, [base, t]);

  async function run(path: string, method: 'PUT' | 'POST' | 'DELETE', body?: unknown) {
    setBusy(true);
    setError('');
    try {
      setView(await api<CustomDomainView>(path, { method, body }));
    } catch (err) {
      setError(t(customDomainErrorKey(err)));
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;

  const reasonKey = customDomainReasonKey(view?.reason);
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(locale);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('description')}</p>

        {view && !view.eligible && (
          <p className="text-sm text-muted-foreground">{t('proRequired')}</p>
        )}
        {view && view.eligible && !view.aliasEnabled && !view.host && (
          <p className="text-sm text-muted-foreground">{t('aliasRequired')}</p>
        )}

        {view && view.eligible && view.aliasEnabled && !view.host && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              if (host.trim()) void run(base, 'PUT', { host: host.trim() });
            }}
          >
            <div className="flex-1 space-y-2">
              <Label htmlFor="custom-domain-host">{t('hostLabel')}</Label>
              <Input
                id="custom-domain-host"
                value={host}
                placeholder="leden.example.be"
                autoComplete="off"
                onChange={(e) => setHost(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy || !host.trim()}>
              {t('register')}
            </Button>
          </form>
        )}

        {view?.host && (
          <div className="space-y-4">
            <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
              <dt className="text-muted-foreground">{t('host')}</dt>
              <dd className="font-mono break-all">{view.host}</dd>
              <dt className="text-muted-foreground">{t('status')}</dt>
              <dd className="space-y-1">
                <Badge variant={customDomainBadgeVariant(view.status)}>
                  {t(`statuses.${view.status}`)}
                </Badge>
                {reasonKey && <p className="text-muted-foreground">{t(reasonKey)}</p>}
              </dd>
              {view.checkedAt && (
                <>
                  <dt className="text-muted-foreground">{t('lastChecked')}</dt>
                  <dd>{fmt(view.checkedAt)}</dd>
                </>
              )}
              {view.releaseAt && (
                <>
                  <dt className="text-muted-foreground">{t('releaseAt')}</dt>
                  <dd>{t('releaseNote', { date: fmt(view.releaseAt) })}</dd>
                </>
              )}
            </dl>

            <div className="space-y-2 text-sm">
              {/* Active: the records stay listed, because removing them ends the domain. */}
              <p>{view.status === 'ACTIVE' ? t('keepRecords') : t('dnsIntro')}</p>
              <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs select-all">
                {`CNAME  ${view.host}  ->  ${view.cnameTarget}`}
                {view.proofTxt && `\nTXT    ${view.proofTxt.name}  =  ${view.proofTxt.value}`}
              </pre>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void run(`${base}/check`, 'POST')}
              >
                {t('checkNow')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t('removeConfirm'))) void run(base, 'DELETE');
                }}
              >
                {t('remove')}
              </Button>
            </div>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
