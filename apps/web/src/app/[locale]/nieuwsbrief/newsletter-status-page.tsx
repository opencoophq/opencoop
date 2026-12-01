import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/routing';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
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
    <div className="min-h-screen bg-background text-foreground">
      <MarketingNav />
      <main className="pt-32 pb-20 md:pt-40">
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
      </main>
      <MarketingFooter showNewsletter={false} />
    </div>
  );
}
