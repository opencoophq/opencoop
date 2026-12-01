'use client';

import { useTranslations } from 'next-intl';
import { Link, usePathname, useRouter } from '@/i18n/routing';
import { Building2, Globe } from 'lucide-react';
import { NewsletterSignup } from '@/components/marketing/newsletter-signup';

const locales = [
  { code: 'nl', label: 'NL' },
  { code: 'en', label: 'EN' },
  { code: 'fr', label: 'FR' },
  { code: 'de', label: 'DE' },
] as const;

/** `showNewsletter={false}` on pages that already show the form (guides, newsletter pages). */
export function MarketingFooter({ showNewsletter = true }: { showNewsletter?: boolean } = {}) {
  const t = useTranslations('landing');
  const tLegal = useTranslations('legal');
  const pathname = usePathname();
  const router = useRouter();

  const switchLocale = (locale: string) => {
    router.replace(pathname, { locale });
  };

  const linkClass =
    'inline-flex min-h-11 items-center underline-offset-4 hover:text-foreground hover:underline transition-colors duration-150 ease-out';

  return (
    <footer className="border-t py-8">
      {showNewsletter && (
        <div className="max-w-6xl mx-auto px-6 pt-4 pb-10 mb-8 border-b">
          <NewsletterSignup source="website-footer" />
        </div>
      )}
      <div className="max-w-6xl mx-auto px-6 flex flex-col gap-4 text-sm text-muted-foreground">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-5 gap-y-1">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4" />
              <span className="font-medium text-foreground">{t('footer.copyright')}</span>
            </div>
            <span>{t('footer.license')}</span>
            <Link href="/contact" className={linkClass}>
              {t('footer.contact')}
            </Link>
            <Link href="/terms" className={linkClass}>
              {tLegal('termsTitle')}
            </Link>
            <Link href="/privacy" className={linkClass}>
              {tLegal('privacyTitle')}
            </Link>
            <Link href="/dpa" className={linkClass}>
              {tLegal('dpaTitle')}
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5" />
            <span className="text-xs">{t('footer.language')}:</span>
            {locales.map((l, i) => (
              <span key={l.code} className="flex items-center gap-2">
                {i > 0 && <span className="text-xs">/</span>}
                <button
                  onClick={() => switchLocale(l.code)}
                  className="inline-flex min-h-11 items-center text-xs underline-offset-4 hover:text-foreground hover:underline transition-colors duration-150 ease-out"
                >
                  {l.label}
                </button>
              </span>
            ))}
          </div>
        </div>

        <p className="text-center sm:text-left">{t('footer.company')}</p>
      </div>
    </footer>
  );
}
