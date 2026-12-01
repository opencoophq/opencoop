import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link, routing } from '@/i18n/routing';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';
import { HeroTitle } from '@/components/marketing/hero-title';
import { publishedGuides } from '@/content/guides';
import { pageMetadata } from '@/lib/seo';

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const revalidate = 3600;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });
  return pageMetadata({
    locale,
    path: '/blog',
    title: t('blog.title'),
    description: t('blog.description'),
  });
}

export default async function GuidesHubPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'guides' });
  const guides = publishedGuides(locale);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <MarketingNav />
      <main className="pt-32 pb-20 md:pt-40">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <HeroTitle>{t('title')}</HeroTitle>
          <p className="mt-6 text-lg text-muted-foreground leading-normal max-w-[62ch]">
            {t('intro')}
          </p>

          {guides.length === 0 ? (
            <p className="mt-12 text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="mt-12 divide-y border-y">
              {guides.map(({ guide, variant }) => (
                <li key={guide.id} className="py-6">
                  <h2 className="text-xl font-semibold leading-snug">
                    <Link
                      href={`/blog/${variant.slug}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {variant.title}
                    </Link>
                  </h2>
                  <p className="mt-2 text-muted-foreground leading-normal max-w-[62ch]">
                    {variant.description}
                  </p>
                  <Link
                    href={`/blog/${variant.slug}`}
                    className="mt-2 inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                  >
                    {t('readMore')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
