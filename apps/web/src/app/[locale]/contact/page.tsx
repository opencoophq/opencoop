import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import ContactPage from './contact-page';

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export const revalidate = 3600;

const BASE_URL = 'https://opencoop.be';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  const languages: Record<string, string> = {};
  for (const loc of routing.locales) {
    languages[loc] = `${BASE_URL}/${loc}/contact`;
  }

  return {
    // Absolute: deeper segments do not inherit the root title template yet.
    title: { absolute: `${t('contact.title')} | OpenCoop` },
    description: t('contact.description'),
    alternates: {
      canonical: `${BASE_URL}/${locale}/contact`,
      languages,
    },
    openGraph: {
      title: t('contact.title'),
      description: t('contact.description'),
      url: `${BASE_URL}/${locale}/contact`,
    },
  };
}

export default function Page() {
  return <ContactPage />;
}
