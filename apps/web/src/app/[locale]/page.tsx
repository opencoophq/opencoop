import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { pageMetadata, SITE_NAME, SITE_URL } from '@/lib/seo';
import HomePage from './home-page';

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

  // The home page is the only page with canonical /<locale>.
  const metadata = pageMetadata({
    locale,
    path: '',
    title: t('home.title'),
    description: t('home.description'),
  });
  return {
    ...metadata,
    title: { absolute: `${t('home.title')} | ${SITE_NAME}` },
  };
}

export default function Page() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'OpenCoop',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    description: 'Open-source cooperative shareholder management platform',
    url: SITE_URL,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'EUR',
    },
    creator: {
      '@type': 'Organization',
      name: 'OpenCoop',
      url: SITE_URL,
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <HomePage />
    </>
  );
}
