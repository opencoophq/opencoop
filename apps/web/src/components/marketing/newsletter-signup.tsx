'use client';

import { useEffect, useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';
import { validateNewsletterForm, type NewsletterFormError } from '@/lib/newsletter-form';

export type NewsletterSource = 'website-gids' | 'website-footer';

const ERROR_KEYS: Record<NewsletterFormError, string> = {
  emailEmpty: 'form.errorEmailEmpty',
  emailInvalid: 'form.errorEmailInvalid',
  consent: 'form.errorConsent',
};

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

// One status request per page load, shared by every form on the page. A failed
// request is not cached, so the next page tries again.
let enabledRequest: Promise<boolean> | null = null;

function fetchNewsletterEnabled(): Promise<boolean> {
  enabledRequest ??= fetch(`${API_URL}/newsletter/status`)
    .then(async (res) => res.ok && (await res.json()).enabled === true)
    .catch(() => {
      enabledRequest = null;
      return false;
    });
  return enabledRequest;
}

/**
 * Newsletter signup (double opt-in through the API, Armlab Brevo list).
 * No cookies, no third-party script: the form posts to our own API only.
 * Renders nothing until the API says the signup is configured, so a site
 * without the Brevo settings never shows a form that cannot work.
 * `className` styles the outer wrapper, which also disappears when hidden.
 */
export function NewsletterSignup({
  source,
  className,
}: {
  source: NewsletterSource;
  className?: string;
}) {
  const t = useTranslations('newsletter');
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const [errors, setErrors] = useState<NewsletterFormError[]>([]);
  const [sendError, setSendError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    fetchNewsletterEnabled().then((value) => {
      if (active) setEnabled(value);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSendError(false);
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const firstName = String(form.get('firstName') ?? '').trim();
    const consent = form.get('consent') === 'on';

    const found = validateNewsletterForm({ email, consent });
    setErrors(found);
    if (found.length > 0) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/newsletter/subscriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          ...(firstName ? { firstName } : {}),
          consent: true,
          locale,
          source,
        }),
      });
      if (res.status === 400) {
        setErrors(['emailInvalid']);
        return;
      }
      if (res.status === 503) {
        // Settings removed since the page loaded: hide the form, as on load.
        enabledRequest = null;
        setEnabled(false);
        return;
      }
      if (!res.ok) throw new Error(`Newsletter signup failed: ${res.status}`);
      router.push('/nieuwsbrief/bevestig');
    } catch {
      setSendError(true);
    } finally {
      setSubmitting(false);
    }
  }

  const emailError = errors.find((e) => e === 'emailEmpty' || e === 'emailInvalid');
  const consentError = errors.includes('consent');

  if (!enabled) return null;

  return (
    <div className={className}>
      <section aria-labelledby={`${id}-title`} className="max-w-xl">
        <h2 id={`${id}-title`} className="text-xl font-semibold leading-tight text-foreground">
          {t('form.title')}
        </h2>
        <p className="mt-2 text-base text-muted-foreground leading-normal max-w-[62ch]">
          {t('form.text')}
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-email`} className="text-foreground">
                {t('form.emailLabel')}
              </Label>
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                autoComplete="email"
                placeholder={t('form.emailPlaceholder')}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? `${id}-email-error` : undefined}
                className="h-11 text-base"
              />
              {emailError && (
                <p id={`${id}-email-error`} className="text-sm text-destructive">
                  {t(ERROR_KEYS[emailError])}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-firstName`} className="text-foreground">
                {t('form.firstNameLabel')}
              </Label>
              <Input
                id={`${id}-firstName`}
                name="firstName"
                autoComplete="given-name"
                maxLength={100}
                placeholder={t('form.firstNamePlaceholder')}
                className="h-11 text-base"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor={`${id}-consent`}
              className="flex min-h-11 items-start gap-3 text-sm text-foreground leading-normal cursor-pointer"
            >
              <input
                id={`${id}-consent`}
                name="consent"
                type="checkbox"
                aria-invalid={consentError ? true : undefined}
                aria-describedby={consentError ? `${id}-consent-error` : undefined}
                className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
              />
              <span>
                {t.rich('form.consent', {
                  privacy: (chunks) => (
                    <Link href="/privacy" className="underline underline-offset-4">
                      {chunks}
                    </Link>
                  ),
                })}
              </span>
            </label>
            {consentError && (
              <p id={`${id}-consent-error`} className="mt-1 text-sm text-destructive">
                {t(ERROR_KEYS.consent)}
              </p>
            )}
          </div>

          {sendError && (
            <p className="text-sm text-destructive" role="alert">
              {t('form.errorSend')}
            </p>
          )}

          <Button
            type="submit"
            size="lg"
            className="h-11 w-full sm:w-auto px-6 text-base"
            disabled={submitting}
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : t('form.submit')}
          </Button>
        </form>
      </section>
    </div>
  );
}
