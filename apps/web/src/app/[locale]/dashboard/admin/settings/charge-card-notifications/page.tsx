'use client';

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { useAdmin } from '@/contexts/admin-context';
import { useShellSlots } from '@/components/app/shell-context';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorState } from '@/components/ui/error-state';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import {
  recipientErrorKey,
  validateRecipientEmail,
  type RecipientErrorKey,
} from './recipient-validation';

interface Recipient {
  id: string;
  email: string;
  enabled: boolean;
  createdAt: string;
}

interface Settings {
  enabled: boolean;
  maxRecipients: number;
  recipients: Recipient[];
}

export default function ChargeCardNotificationsPage() {
  const t = useTranslations('chargeCards.notifications');
  const tAdmin = useTranslations('admin');
  const { selectedCoop } = useAdmin();
  const shell = useShellSlots();
  const inputId = useId();
  const errorId = useId();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<RecipientErrorKey | null>(null);
  const [busy, setBusy] = useState(false);

  const base = selectedCoop ? `/admin/coops/${selectedCoop.id}/charge-card-notifications` : null;

  const toast = useCallback(
    (
      message: string,
      tone: 'ok' | 'error' = 'ok',
      action?: { label: string; onClick: () => void },
    ) => {
      // Outside the app shell (tests) there is no toast slot; the page still works.
      shell?.showToast({ message, tone, action }, 6000);
    },
    [shell],
  );

  const load = useCallback(async () => {
    if (!base) return;
    setLoadFailed(false);
    try {
      setSettings(await api<Settings>(base));
    } catch {
      setLoadFailed(true);
    }
  }, [base]);

  useEffect(() => {
    setSettings(null);
    void load();
  }, [load]);

  const add = async (address: string): Promise<Recipient | null> => {
    if (!base) return null;
    const created = await api<Recipient>(`${base}/recipients`, {
      method: 'POST',
      body: { email: address },
    });
    setSettings((prev) => (prev ? { ...prev, recipients: [...prev.recipients, created] } : prev));
    return created;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings || busy) return;
    const local = validateRecipientEmail(
      email,
      settings.recipients.map((r) => r.email),
      settings.maxRecipients,
    );
    if (local) {
      setFieldError(local);
      return;
    }
    setBusy(true);
    try {
      const created = await add(email);
      setEmail('');
      setFieldError(null);
      if (created) toast(t('toast.added', { email: created.email }));
    } catch (err) {
      setFieldError(recipientErrorKey((err as { code?: string }).code));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (recipient: Recipient) => {
    if (!base) return;
    try {
      await api(`${base}/recipients/${recipient.id}`, { method: 'DELETE' });
      setSettings((prev) =>
        prev ? { ...prev, recipients: prev.recipients.filter((r) => r.id !== recipient.id) } : prev,
      );
      toast(t('toast.removed', { email: recipient.email }), 'ok', {
        label: t('toast.undo'),
        onClick: () => {
          add(recipient.email).catch(() => toast(t('errors.saveFailed'), 'error'));
        },
      });
    } catch {
      toast(t('errors.saveFailed'), 'error');
    }
  };

  const toggle = async () => {
    if (!base || !settings || busy) return;
    const next = !settings.enabled;
    setBusy(true);
    try {
      const updated = await api<Settings>(base, { method: 'PATCH', body: { enabled: next } });
      setSettings(updated);
      setFieldError(null);
      toast(next ? t('toast.enabled') : t('toast.disabled'));
    } catch {
      toast(t('errors.saveFailed'), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!selectedCoop) return <p className="text-muted-foreground">{tAdmin('selectCoop')}</p>;
  if (loadFailed) return <ErrorState onRetry={() => void load()} />;
  if (!settings) {
    return (
      <div className="flex justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const off = !settings.enabled;

  return (
    <div className="max-w-[640px]">
      <Link
        href="/dashboard/admin/settings"
        className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        {t('back')}
      </Link>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold leading-none tracking-tight">{t('title')}</h1>
            <p className="text-sm text-muted-foreground">{t('explanation')}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-sm text-muted-foreground" aria-hidden="true">
              {settings.enabled ? t('toggleOn') : t('toggleOff')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.enabled}
              aria-label={settings.enabled ? t('toggleOn') : t('toggleOff')}
              disabled={busy}
              onClick={() => void toggle()}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 ${
                settings.enabled ? 'bg-primary' : 'bg-input'
              }`}
            >
              <span
                className={`pointer-events-none block h-5 w-5 rounded-full bg-background shadow transition-transform ${
                  settings.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <form onSubmit={onSubmit} noValidate className="space-y-2">
            <Label htmlFor={inputId}>{t('emailLabel')}</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id={inputId}
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder={t('emailPlaceholder')}
                value={email}
                disabled={off}
                aria-invalid={fieldError ? true : undefined}
                aria-describedby={fieldError ? errorId : undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldError) setFieldError(null);
                }}
                className="sm:flex-1"
              />
              <Button type="submit" disabled={off || busy}>
                {t('add')}
              </Button>
            </div>
            {fieldError && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {t(`errors.${fieldError}`)}
              </p>
            )}
          </form>

          <div className={off ? 'opacity-60' : undefined} aria-disabled={off || undefined}>
            {settings.recipients.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">{t('empty')}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {settings.recipients.map((r) => (
                  <li
                    key={r.id}
                    className="flex h-12 items-center justify-between gap-3 pl-3 pr-1.5"
                  >
                    <span className="truncate text-sm">
                      {r.email}
                      {!r.enabled && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          ({t('recipientOff')})
                        </span>
                      )}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      aria-label={t('remove', { email: r.email })}
                      onClick={() => void remove(r)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-xs text-muted-foreground">{t('footer')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
