import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { LegalDocument } from '@/components/legal/legal-document';
import { getLegalMarkdown } from '@/content/legal';
import { dpaPdfPath, LEGAL_LOCALES, type LegalLocale } from '@opencoop/shared';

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
  const t = await getTranslations({ locale, namespace: 'legal' });

  const languages: Record<string, string> = {};
  for (const loc of routing.locales) {
    languages[loc] = `${BASE_URL}/${loc}/dpa`;
  }

  return {
    title: t('dpaTitle'),
    alternates: {
      languages,
      canonical: `${BASE_URL}/${locale}/dpa`,
    },
  };
}

export default async function DpaPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'legal' });
  const pdfLocale: LegalLocale = (LEGAL_LOCALES as readonly string[]).includes(locale)
    ? (locale as LegalLocale)
    : 'nl';

  return (
    <LegalDocument
      markdown={getLegalMarkdown('dpa', locale)}
      afterLastUpdated={
        <a
          href={dpaPdfPath(pdfLocale)}
          download
          className="mb-8 inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium hover:bg-muted"
        >
          {t('dpaDownloadPdf')}
        </a>
      }
    />
  );
}
