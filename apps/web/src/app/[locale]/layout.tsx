import { homeCanvas, resolveHomeTheme } from './home-theme';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { ThemeProvider } from 'next-themes';
import Script from 'next/script';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { routing } from '@/i18n/routing';
import { SITE_NAME } from '@/lib/seo';
import { LocaleProvider } from '@/contexts/locale-context';
import { CookieNotice } from '@/components/cookie-notice';
import { ZodErrorMessages } from '@/components/zod-error-messages';

const inter = Inter({ subsets: ['latin'] });

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'metadata' });

  // No canonical or hreflang here: a layout value would leak to every page below
  // (all of them would claim to be /<locale>). Each indexable page sets its own.
  return {
    // The root layout's template adds " | OpenCoop" to this default; pages below use ours.
    title: {
      default: t('home.title'),
      template: `%s | ${SITE_NAME}`,
    },
    description: t('home.description'),
    openGraph: {
      locale:
        locale === 'nl' ? 'nl_BE' : locale === 'fr' ? 'fr_FR' : locale === 'de' ? 'de_DE' : 'en_US',
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as 'nl' | 'en' | 'fr' | 'de')) {
    notFound();
  }

  setRequestLocale(locale);

  const messages = await getMessages();

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
          if (${JSON.stringify(['/', '/' + locale, '/' + locale + '/'])}.includes(location.pathname)) {
            const mode = (${resolveHomeTheme.toString()})();
            document.documentElement.dataset.theme = mode;
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ${JSON.stringify(homeCanvas)}[mode]);
          }
        `,
          }}
        />
      </head>
      <body className={inter.className}>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <NextIntlClientProvider messages={messages}>
            <ZodErrorMessages />
            <LocaleProvider>
              {children}
              <CookieNotice />
            </LocaleProvider>
          </NextIntlClientProvider>
        </ThemeProvider>
        <Script
          defer
          src="https://analytics.armlab.com/script.js"
          data-website-id="67514e30-e65b-47ca-94d8-028362de7cb8"
        />
      </body>
    </html>
  );
}
