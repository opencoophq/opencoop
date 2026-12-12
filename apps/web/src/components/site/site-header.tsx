'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import { Logo } from './brand';
import { ThemeSwitch } from './theme-switch';

export function DocsLink() {
  const t = useTranslations('homepage');
  return <a href="https://docs.opencoop.be">{t('docs')}</a>;
}

/** The approved one-row header (PR #389), shared by the homepage and every marketing page. */
export function SiteHeader({ brandHref = '/' }: { brandHref?: '/' | '#top' }) {
  const t = useTranslations('homepage');
  const nav = useTranslations('landing.nav');
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const modal = drawer.current!;
    const dismissLink = (event: MouseEvent) => {
      if ((event.target as Element).closest('a')) modal.close();
    };
    modal.addEventListener('click', dismissLink);
    const desktop = matchMedia('(min-width: 900px)');
    const close = () => {
      if (desktop.matches) drawer.current?.close();
    };
    desktop.addEventListener('change', close);
    return () => {
      modal.removeEventListener('click', dismissLink);
      desktop.removeEventListener('change', close);
    };
  }, []);

  const current = (href: string) => (pathname === href ? 'page' : undefined);
  const links = (
    <>
      <Link href="/pricing" aria-current={current('/pricing')}>
        {t('pricing')}
      </Link>
      <Link href="/demo" aria-current={current('/demo')}>
        {nav('demo')}
      </Link>
      <Link href="/migration" aria-current={current('/migration')}>
        {t('migration')}
      </Link>
      <DocsLink />
    </>
  );
  const brand = <Logo height={28} decorative />;
  return (
    <>
      <a className="skip" href="#main">
        {t('skip')}
      </a>
      <header className="site-header">
        <div className="frame header-row">
          {brandHref === '#top' ? (
            <a className="brand" href="#top" aria-label={t('home')}>
              {brand}
            </a>
          ) : (
            <Link className="brand" href="/" aria-label={t('home')}>
              {brand}
            </Link>
          )}
          <nav className="nav" aria-label={t('nav')}>
            {links}
          </nav>
          <div className="header-actions">
            <ThemeSwitch />
            <Link className="btn btn-ghost btn-sm hide-drawer" href="/login">
              {t('login')}
            </Link>
            <Link className="btn btn-primary btn-sm hide-drawer" href="/pricing">
              {t('start')}
            </Link>
            <button
              type="button"
              className="menu-btn"
              aria-expanded={open}
              aria-label={t('open')}
              aria-controls="drawer"
              onClick={() => {
                drawer.current?.showModal();
                setOpen(true);
              }}
            >
              <Menu className="icon" aria-hidden />
            </button>
          </div>
        </div>
      </header>
      <dialog
        id="drawer"
        className="drawer"
        aria-label={t('nav')}
        aria-modal="true"
        ref={drawer}
        onClose={() => setOpen(false)}
      >
        <div className="drawer-panel">
          <div className="drawer-top">
            <span className="drawer-logo">
              <Logo height={26} />
            </span>
            <button
              className="menu-btn"
              type="button"
              aria-label={t('close')}
              onClick={() => drawer.current?.close()}
            >
              <X className="icon" aria-hidden />
            </button>
          </div>
          <nav className="drawer-nav" aria-label={t('nav')}>
            {links}
            <Link href="/login">{t('login')}</Link>
          </nav>
          <div className="drawer-theme">
            <span id="themeLbl">{t('display')}</span>
            <ThemeSwitch pill labelId="themeLbl" />
          </div>
          <div className="drawer-cta">
            <Link href="/pricing" className="btn btn-primary">
              {t('start')}
            </Link>
            <Link href="/contact" className="btn btn-secondary">
              {t('contact')}
            </Link>
          </div>
        </div>
        <button
          type="button"
          className="drawer-scrim"
          tabIndex={-1}
          aria-label={t('close')}
          onClick={() => drawer.current?.close()}
        />
      </dialog>
    </>
  );
}
