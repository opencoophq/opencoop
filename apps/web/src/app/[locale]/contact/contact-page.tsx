'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { HeroTitle } from '@/components/marketing/hero-title';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SUPPORT_EMAIL } from '@/config/marketing';
import { CheckCircle2, Loader2 } from 'lucide-react';

const TOPICS = [
  { value: 'demo', key: 'topicDemo' },
  { value: 'migration', key: 'topicMigration' },
  { value: 'other', key: 'topicOther' },
] as const;

// 16px text so iOS Safari does not zoom into the field on focus.
const FIELD_CLASS = 'h-11 text-base';

function RequiredMark({ label }: { label: string }) {
  return (
    <>
      <span aria-hidden="true" className="text-destructive">
        {' '}
        *
      </span>
      <span className="sr-only"> ({label})</span>
    </>
  );
}

export default function ContactPage() {
  const t = useTranslations('contact');
  const locale = useLocale();
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(false);

    const form = new FormData(e.currentTarget);
    const optional = (name: string) => {
      const value = String(form.get(name) ?? '').trim();
      return value === '' ? undefined : value;
    };

    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
      const res = await fetch(`${apiUrl}/migration-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          coopName: form.get('coopName'),
          estimatedShareholders: optional('estimatedShareholders'),
          topic: form.get('topic'),
          message: optional('message'),
          locale,
        }),
      });
      if (!res.ok) throw new Error(`Contact request failed: ${res.status}`);
      setSuccess(true);
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  }

  const required = t('form.required');

  return (
    <div className="min-h-screen bg-background text-foreground">
      <MarketingNav />

      <main className="pt-32 pb-20 md:pt-40">
        <div className="max-w-2xl mx-auto px-4 sm:px-6">
          <HeroTitle>{t('title')}</HeroTitle>
          <p className="mt-6 text-lg text-muted-foreground leading-normal max-w-[62ch]">
            {t('intro')}
          </p>

          <div className="mt-10 rounded-xl border bg-card p-6 sm:p-8 shadow-sm">
            {success ? (
              <output className="py-6 flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-green-600 shrink-0 mt-0.5" />
                <p className="text-lg leading-normal">{t('form.success')}</p>
              </output>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid sm:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <Label htmlFor="name">
                      {t('form.name')}
                      <RequiredMark label={required} />
                    </Label>
                    <Input
                      id="name"
                      name="name"
                      required
                      maxLength={200}
                      autoComplete="name"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="email">
                      {t('form.email')}
                      <RequiredMark label={required} />
                    </Label>
                    <Input
                      id="email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-5">
                  <div className="space-y-2">
                    <Label htmlFor="coopName">
                      {t('form.organisation')}
                      <RequiredMark label={required} />
                    </Label>
                    <Input
                      id="coopName"
                      name="coopName"
                      required
                      maxLength={200}
                      autoComplete="organization"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="estimatedShareholders">{t('form.shareholders')}</Label>
                    <Input
                      id="estimatedShareholders"
                      name="estimatedShareholders"
                      inputMode="numeric"
                      maxLength={100}
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="topic">{t('form.topic')}</Label>
                  <select
                    id="topic"
                    name="topic"
                    defaultValue="demo"
                    className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    {TOPICS.map((topic) => (
                      <option key={topic.value} value={topic.value}>
                        {t(`form.${topic.key}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="message">{t('form.message')}</Label>
                  <Textarea
                    id="message"
                    name="message"
                    rows={5}
                    maxLength={5000}
                    className="text-base"
                  />
                </div>

                {error && (
                  <p className="text-sm text-destructive" role="alert">
                    {t('form.error')}
                  </p>
                )}

                <Button
                  type="submit"
                  size="lg"
                  className="w-full h-12 text-base"
                  disabled={submitting}
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : t('form.submit')}
                </Button>
              </form>
            )}
          </div>

          <section aria-labelledby="company-title" className="mt-16">
            <h2 id="company-title" className="text-2xl font-bold tracking-tight leading-tight">
              {t('company.title')}
            </h2>
            <p className="mt-3 text-muted-foreground leading-normal max-w-[62ch]">
              {t.rich('company.text', {
                email: (chunks) => (
                  <a
                    href={`mailto:${SUPPORT_EMAIL}`}
                    className="text-foreground underline underline-offset-4"
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </section>
        </div>
      </main>

      <MarketingFooter />
    </div>
  );
}
