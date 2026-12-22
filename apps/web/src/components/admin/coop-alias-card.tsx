'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { aliasToggleState, type CoopAliasState } from '@/lib/coop-alias';

/**
 * `<slug>.opencoop.be` alias (Professional). Saves on toggle through its own
 * endpoint, not with the settings form. Render it with `key={coopId}` so a
 * coop switch starts from an empty state.
 */
export function CoopAliasCard({ coopId }: { coopId: string }) {
  const t = useTranslations('admin.settings.alias');
  const [state, setState] = useState<CoopAliasState | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api<CoopAliasState>(`/admin/coops/${coopId}/alias`)
      .then((s) => {
        if (!cancelled) setState(s);
      })
      .catch(() => {
        if (!cancelled) setError(t('loadError'));
      });
    return () => {
      cancelled = true;
    };
  }, [coopId, t]);

  const toggle = aliasToggleState(state);

  async function onChange(enabled: boolean) {
    setSaving(true);
    setError('');
    try {
      const next = await api<CoopAliasState>(`/admin/coops/${coopId}/alias`, {
        method: 'PUT',
        body: { enabled },
      });
      setState(next);
    } catch (err) {
      const status = (err as { status?: number }).status;
      // A 403 on an eligible (Pro) coop is the expired-subscription check.
      if (status === 403 && enabled) {
        setError(state?.eligible ? t('subscriptionRequired') : t('forbidden'));
      } else {
        setError(t('error'));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('description')}</p>
        {state && (
          <dl className="grid gap-2 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
            <dt className="text-muted-foreground">{t('host')}</dt>
            <dd className="font-mono break-all">{state.aliasHost}</dd>
            <dt className="text-muted-foreground">{t('cnameTarget')}</dt>
            <dd className="font-mono break-all">{state.cnameTarget}</dd>
          </dl>
        )}
        <div className="flex items-center gap-2">
          <Checkbox
            id="coop-alias-enabled"
            checked={toggle.checked}
            disabled={!toggle.canToggle || saving}
            onCheckedChange={(c) => onChange(!!c)}
          />
          <Label htmlFor="coop-alias-enabled">{t('enabled')}</Label>
        </div>
        {toggle.showInactiveNotice && (
          <p className="text-sm text-muted-foreground">{t('inactiveNotice')}</p>
        )}
        {toggle.showUpgradeHint && (
          <p className="text-sm text-muted-foreground">
            {t('upgradeHint')}{' '}
            <Link href="/dashboard/admin/billing" className="underline">
              {t('upgradeLink')}
            </Link>
          </p>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
