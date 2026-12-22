'use client';
import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';
import { Moon, Sun } from 'lucide-react';
import { SITE_CANVAS } from '@/lib/theme';

/**
 * The compact Day/Night switch (36x36 in the header, a pill in the drawer). The theme
 * itself lives in next-themes (storage key oc-theme, html[data-theme] + .dark), which
 * follows prefers-color-scheme until the visitor picks one. The sun/moon icon is chosen
 * by CSS from html[data-theme], so it is right on first paint.
 */
export function ThemeSwitch({ pill = false, labelId }: { pill?: boolean; labelId?: string }) {
  const t = useTranslations('homepage');
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    setMounted(true);
    return () => {
      clearTimeout(timer.current);
      document.documentElement.classList.remove('theme-anim');
    };
  }, []);

  // Browser chrome (address bar) follows the explicit choice too, not only the OS setting.
  useEffect(() => {
    if (resolvedTheme !== 'light' && resolvedTheme !== 'dark') return;
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute('content', SITE_CANVAS[resolvedTheme]));
  }, [resolvedTheme]);

  // Until hydration the stored choice is unknown here; Night is the no-script default.
  const dark = mounted ? resolvedTheme === 'dark' : true;
  const title = t(dark ? 'light' : 'dark');

  function toggle() {
    const root = document.documentElement;
    root.classList.add('theme-anim');
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => root.classList.remove('theme-anim'), 320);
    setTheme(dark ? 'light' : 'dark');
  }

  return (
    <button
      type="button"
      className={pill ? 'theme-btn theme-btn-text' : 'theme-btn'}
      data-theme-toggle=""
      onClick={toggle}
      aria-label={t(dark ? 'switchLight' : 'switchDark')}
      aria-describedby={labelId}
      title={title}
    >
      <Sun className="icon icon-sun" aria-hidden />
      <Moon className="icon icon-moon" aria-hidden />
      {pill && title}
    </button>
  );
}
