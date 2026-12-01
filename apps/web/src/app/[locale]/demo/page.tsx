import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { pageMetadata } from '@/lib/seo';
import DemoPage from './demo-page';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  return pageMetadata({
    locale,
    path: '/demo',
    title: t('demo.title'),
    description: t('demo.description'),
  });
}

export default function Page() {
  return <DemoPage />;
}
