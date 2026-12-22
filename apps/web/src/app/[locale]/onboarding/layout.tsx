import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NOINDEX } from '@/lib/seo';
import { FocusShell } from '@/components/site/site-shell';

// The page is a client component, so its metadata lives here. Sign-up steps stay out of search.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });
  return {
    title: t('onboarding.title'),
    description: t('onboarding.description'),
    robots: NOINDEX,
  };
}

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <FocusShell>{children}</FocusShell>;
}
