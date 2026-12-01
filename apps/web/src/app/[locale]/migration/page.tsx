import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { pageMetadata } from '@/lib/seo';
import MigrationPage from './migration-page';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  return pageMetadata({
    locale,
    path: '/migration',
    title: t('migration.title'),
    description: t('migration.description'),
  });
}

export default function Page() {
  return <MigrationPage />;
}
