import type { Metadata, Viewport } from 'next';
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
import { SITE_CANVAS, THEME_MIGRATION_SCRIPT, THEME_STORAGE_KEY } from '@/lib/theme';
import '@/styles/oc-tokens.css';
import '@/styles/oc-site.css';
import '@/styles/oc-app.css';

const inter = Inter({ subsets: ['latin'] });

// Browser chrome follows the OS setting on first paint; ThemeSwitch updates it on a choice.
export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: SITE_CANVAS.light },
    { media: '(prefers-color-scheme: dark)', color: SITE_CANVAS.dark },
  ],
};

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
    // Icons only: coop pages are white-label, so the OpenCoop manifest and share image are
    // set per marketing page (pageMetadata), not here.
    icons: {
      apple: '/home/apple-touch-icon-180.png',
      icon: [16, 32, 192, 512].map((size) => ({
        url: '/home/' + (size < 100 ? 'favicon' : 'pwa') + '-' + size + '.png',
        sizes: size + 'x' + size,
        type: 'image/png',
      })),
    },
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
        <script dangerouslySetInnerHTML={{ __html: THEME_MIGRATION_SCRIPT }} />
      </head>
      <body className={inter.className}>
        <ThemeProvider
          attribute={['class', 'data-theme']}
          storageKey={THEME_STORAGE_KEY}
          defaultTheme="system"
          enableSystem
        >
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
