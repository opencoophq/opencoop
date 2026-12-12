import { homeCanvas } from './home-theme';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { pageMetadata, SITE_NAME, SITE_URL } from '@/lib/seo';
import HomePage from './home-page';

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const viewport = { colorScheme: 'light dark', themeColor: homeCanvas.dark };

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
  const image = '/home/og-image-1200x630.png';
  return {
    ...metadata,
    openGraph: { ...metadata.openGraph, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', images: [image] },
    manifest: '/home/site.webmanifest',
    icons: {
      apple: '/home/apple-touch-icon-180.png',
      icon: [16, 32, 192, 512].map((size) => ({
        url: '/home/' + (size < 100 ? 'favicon' : 'pwa') + '-' + size + '.png',
        sizes: size + 'x' + size,
        type: 'image/png',
      })),
    },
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
