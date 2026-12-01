import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { pageMetadata } from '@/lib/seo';
import FeatureRequestPage from './feature-request-page';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  return pageMetadata({
    locale,
    path: '/feature-request',
    title: t('featureRequest.title'),
    description: t('featureRequest.description'),
  });
}

export default function Page() {
  return <FeatureRequestPage />;
}
