'use client';
import Image from 'next/image';
import { useLayoutEffect, useRef, useState } from 'react';
import { Menu, X, Sun, Moon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { resolveHomeTheme } from './home-theme';

export function Logo({ height }: { height: 24 | 26 | 28 }) {
  return (
    <>
      {(['dark', 'light'] as const).map((mode) => (
        <Image
          unoptimized
          loading="eager"
          key={mode}
          className={'logo-on-' + mode}
          src={'/home/lockup-horizontal-' + mode + '.svg'}
          width={Math.round((151 * height) / 28)}
          height={height}
          alt={height === 28 ? '' : 'OpenCoop'}
        />
      ))}
    </>
  );
}
export function Docs() {
  const t = useTranslations('homepage');
  return <a href="https://docs.opencoop.be">{t('docs')}</a>;
}

export default function HomeHeader() {
  const t = useTranslations('homepage');
  const nav = useTranslations('landing.nav');
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(true);
  const timer = useRef<number | undefined>(undefined);

  function apply(mode: 'dark' | 'light') {
    document.documentElement.dataset.theme = mode;
    setDark(mode === 'dark');
    const canvas = getComputedStyle(document.querySelector('.oc-home')!)
      .getPropertyValue('--oc-canvas')
      .trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  }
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
    const sync = () => apply(resolveHomeTheme());
    sync();
    desktop.addEventListener('change', close);
    window.addEventListener('popstate', sync);
    return () => {
      modal.removeEventListener('click', dismissLink);
      desktop.removeEventListener('change', close);
      window.removeEventListener('popstate', sync);
      clearTimeout(timer.current);
      document.documentElement.classList.remove('theme-anim');
      delete document.documentElement.dataset.theme;
    };
  }, []);

  function toggle() {
    const next = dark ? 'light' : 'dark';
    const root = document.documentElement;
    root.classList.add('theme-anim');
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => root.classList.remove('theme-anim'), 320);
    apply(next);
    try {
      localStorage.setItem('oc-theme', next);
    } catch {
      /* The current page still switches. */
    }
  }
  function control(pill = false) {
    const title = t(dark ? 'light' : 'dark');
    return (
      <button
        type="button"
        className={pill ? 'theme-btn theme-btn-text' : 'theme-btn'}
        data-theme-toggle=""
        onClick={toggle}
        aria-label={t(dark ? 'switchLight' : 'switchDark')}
        aria-describedby={pill ? 'themeLbl' : undefined}
        title={title}
      >
        <Sun className="icon icon-sun" aria-hidden />
        <Moon className="icon icon-moon" aria-hidden />
        {pill && title}
      </button>
    );
  }
  const login = <Link href="/login">{t('login')}</Link>;
  const links = (
    <>
      <Link href="/pricing">{t('pricing')}</Link>
      <Link href="/demo">{nav('demo')}</Link>
      <Link href="/migration">{t('migration')}</Link>
      <Docs />
    </>
  );
  return (
    <>
      <a className="skip" href="#main">
        {t('skip')}
      </a>
      <header className="site-header">
        <div className="frame header-row">
          <a className="brand" href="#top" aria-label={t('home')}>
            <Logo height={28} />
          </a>
          <nav className="nav" aria-label={t('nav')}>
            {links}
          </nav>
          <div className="header-actions">
            {control()}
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
            {login}
          </nav>
          <div className="drawer-theme">
            <span id="themeLbl">{t('display')}</span>
            {control(true)}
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
