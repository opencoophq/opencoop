'use client';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link, routing, usePathname } from '@/i18n/routing';
import { NewsletterSignup } from '@/components/marketing/newsletter-signup';
import { Logo } from './brand';
import { DocsLink } from './site-header';

/** Path of this page per locale, for pages whose slug differs or is missing per language. */
export type LocalePaths = Readonly<Record<string, string>>;

/**
 * Links to this page in the other languages. The query string is kept, so a reset or
 * magic link keeps its token. It is read after mount: `useSearchParams` would make every
 * static page render on the client.
 */
export function LocaleLinks({
  className,
  localePaths,
}: {
  className?: string;
  localePaths?: LocalePaths;
}) {
  const footer = useTranslations('landing.footer');
  const pathname = usePathname();
  const [query, setQuery] = useState<Record<string, string>>({});
  useEffect(() => {
    setQuery(Object.fromEntries(new URLSearchParams(window.location.search)));
  }, [pathname]);
  return (
    <nav className={className} aria-label={footer('language')}>
      {routing.locales.map((locale) => (
        <Link
          key={locale}
          href={{ pathname: localePaths?.[locale] ?? pathname, query }}
          locale={locale}
          hrefLang={locale}
        >
          {locale.toUpperCase()}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The approved footer (PR #389). `showNewsletter={false}` on pages that already show the
 * newsletter form (guides, newsletter status pages).
 */
export function SiteFooter({
  showNewsletter = true,
  localePaths,
}: {
  showNewsletter?: boolean;
  localePaths?: LocalePaths;
}) {
  const legal = useTranslations('legal');
  const footer = useTranslations('landing.footer');
  const t = useTranslations('homepage');
  return (
    <footer className="site-footer">
      {showNewsletter && (
        <NewsletterSignup
          source="website-footer"
          className="max-w-6xl mx-auto px-6 pt-4 pb-10 mb-8 border-b"
        />
      )}
      <div className="frame footer-row">
        <span className="footer-logo">
          <Logo height={24} />
        </span>
        <details className="company">
          <summary>© 2026 OpenCoop · Armlab BV · AGPL-3.0</summary>
          <p>{footer('company')}</p>
          <div className="footer-links">
            <Link href="/privacy">{legal('privacyTitle')}</Link>
            <Link href="/terms">{legal('termsTitle')}</Link>
            <Link href="/dpa">{legal('dpaTitle')}</Link>
            <Link href="/contact">{footer('contact')}</Link>
          </div>
          <LocaleLinks className="footer-links" localePaths={localePaths} />
        </details>
        <nav className="footer-links" aria-label={t('footer')}>
          <DocsLink />
          <Link href="/pricing">{t('pricing')}</Link>
        </nav>
      </div>
    </footer>
  );
}
