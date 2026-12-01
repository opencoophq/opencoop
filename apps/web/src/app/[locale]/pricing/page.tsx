import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { pageMetadata } from '@/lib/seo';
import { PricingPage } from './pricing-page';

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
    path: '/pricing',
    title: t('pricing.title'),
    description: t('pricing.description'),
  });
}

export default function Page() {
  const isWaitlistMode = process.env.LAUNCH_MODE === 'waitlist';
  return <PricingPage isWaitlistMode={isWaitlistMode} />;
}
