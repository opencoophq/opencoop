import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Logo } from './brand';
import { SiteFooter, LocaleLinks, type LocalePaths } from './site-footer';
import { SiteHeader } from './site-header';
import { ThemeSwitch } from './theme-switch';

/**
 * Marketing and legal pages: the approved header, the page, the approved footer.
 * `backdrop` adds the homepage glow and hairline grid behind the top of the page.
 */
export function SiteShell({
  children,
  showNewsletter = true,
  backdrop = false,
  localePaths,
}: {
  children: ReactNode;
  showNewsletter?: boolean;
  backdrop?: boolean;
  /** Per-locale paths when this page's path differs per language (guides). */
  localePaths?: LocalePaths;
}) {
  return (
    <div className="oc-site">
      <SiteHeader />
      <main id="main" className="oc-page-main">
        {backdrop && <div className="oc-backdrop" aria-hidden />}
        {children}
      </main>
      <SiteFooter showNewsletter={showNewsletter} localePaths={localePaths} />
    </div>
  );
}

/**
 * Auth, invitation, confirmation and error pages: logo, Day/Night switch, the content
 * centred on the canvas, then legal and language links. No marketing navigation.
 */
export function FocusShell({ children }: { children: ReactNode }) {
  const t = useTranslations('homepage');
  const legal = useTranslations('legal');
  return (
    <div className="oc-site oc-focus">
      <div className="oc-backdrop" aria-hidden />
      <header className="frame focus-bar">
        <Link className="brand" href="/" aria-label={t('home')}>
          <Logo height={28} decorative />
        </Link>
        <ThemeSwitch />
      </header>
      <main id="main" className="focus-main">
        {children}
      </main>
      <footer className="focus-foot">
        <span>© 2026 OpenCoop</span>
        <Link href="/privacy">{legal('privacyTitle')}</Link>
        <Link href="/terms">{legal('termsTitle')}</Link>
        <LocaleLinks className="flex gap-3" />
      </footer>
    </div>
  );
}

/**
 * White-label pages a cooperative shows its members (login, registration, kiosk, RSVP):
 * the Day/Night palette and switch, but no OpenCoop logo or navigation.
 */
export function CoopShell({ children }: { children: ReactNode }) {
  return (
    <div className="oc-site relative min-h-screen">
      <div className="coop-theme-slot">
        <ThemeSwitch />
      </div>
      {children}
    </div>
  );
}
