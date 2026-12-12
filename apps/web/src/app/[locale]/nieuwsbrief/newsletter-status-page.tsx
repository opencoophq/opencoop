import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/routing';
import { SiteShell } from '@/components/site/site-shell';
import { HeroTitle } from '@/components/marketing/hero-title';

/** Shared body of /nieuwsbrief/bevestig (after submit) and /nieuwsbrief/bevestigd (after the click). */
export async function NewsletterStatusPage({
  locale,
  step,
}: {
  locale: string;
  step: 'pending' | 'confirmed';
}) {
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'newsletter' });

  return (
    <SiteShell showNewsletter={false}>
      <div className="pt-16 pb-20 md:pt-24">
        <div className="max-w-2xl mx-auto px-4 sm:px-6">
          <HeroTitle>{t(`${step}.title`)}</HeroTitle>
          <p className="mt-6 text-lg text-muted-foreground leading-normal max-w-[62ch]">
            {step === 'pending'
              ? t('pending.text')
              : t.rich('confirmed.text', {
                  // Links "gidsen" to the guides hub of the locale (/[locale]/blog, added in #306).
                  guides: (chunks) => (
                    <Link href="/blog" className="text-foreground underline underline-offset-4">
                      {chunks}
                    </Link>
                  ),
                })}
          </p>
        </div>
      </div>
    </SiteShell>
  );
}
