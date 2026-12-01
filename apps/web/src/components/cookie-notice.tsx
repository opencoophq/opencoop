'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { Cookie } from 'lucide-react';

const STORAGE_KEY = 'opencoop-cookie-notice-dismissed';
/** Set on <html> while the banner shows; globals.css pads <body> by this much. */
const SPACE_VAR = '--cookie-notice-space';

export function CookieNotice() {
  const t = useTranslations('cookies');
  const [visible, setVisible] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!localStorage.getItem(STORAGE_KEY)) {
      setVisible(true);
    }
  }, []);

  // The banner is fixed to the bottom of the screen. While it shows, the page
  // gets the same space at its end, so the last content (footer, a short page's
  // body) can always scroll clear of it instead of staying underneath.
  useEffect(() => {
    const banner = bannerRef.current;
    const root = document.documentElement;
    if (!visible || !banner) return;
    const update = () => root.style.setProperty(SPACE_VAR, `${banner.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(banner);
    return () => {
      observer.disconnect();
      root.style.removeProperty(SPACE_VAR);
    };
  }, [visible]);

  const dismiss = () => {
    localStorage.setItem(STORAGE_KEY, '1');
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div ref={bannerRef} className="fixed bottom-0 left-0 right-0 z-50 sm:p-6 pointer-events-none">
      {/* Phones: a full-width bar on the bottom edge, so no page content shows below it.
          Larger screens: a floating card. */}
      <div className="pointer-events-auto mx-auto max-w-3xl border-t sm:border sm:rounded-lg bg-background sm:bg-background/95 sm:backdrop-blur-sm shadow-lg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 flex items-center gap-3 sm:gap-4">
        <Cookie className="hidden sm:block h-5 w-5 shrink-0 text-muted-foreground" />
        <p className="flex-1 text-sm leading-snug text-muted-foreground">
          {t('banner')}{' '}
          <Link
            href="/privacy"
            className="underline underline-offset-2 hover:text-foreground transition-colors duration-150 ease-out"
          >
            {t('learnMore')}
          </Link>
        </p>
        <Button variant="outline" onClick={dismiss} className="shrink-0 h-11 min-w-11 px-4">
          {t('dismiss')}
        </Button>
      </div>
    </div>
  );
}
