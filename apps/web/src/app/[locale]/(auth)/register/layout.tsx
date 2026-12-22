import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NOINDEX } from '@/lib/seo';

// The page is a client component, so its metadata lives here. Sign-up steps stay out of search.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });
  return {
    title: t('register.title'),
    description: t('register.description'),
    robots: NOINDEX,
  };
}

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
