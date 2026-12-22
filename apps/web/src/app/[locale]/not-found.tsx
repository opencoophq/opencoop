import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { FocusShell } from '@/components/site/site-shell';

// Renders for every notFound() under [locale], server- or client-side, inside the locale
// layout: <html lang>, theme and translations come from there. Next passes no params to
// not-found; next-intl resolves the locale from the request. Requests outside a locale
// segment use app/not-found.tsx instead.
export default function LocaleNotFound() {
  const t = useTranslations('errors');

  return (
    <FocusShell>
      <div data-testid="locale-not-found" className="mx-auto max-w-xl text-center">
        <p className="oc-eyebrow num">404</p>
        <h1 className="mt-3 text-[31px]/[1.15] font-bold md:text-[40px]/[1.12]">{t('notFound')}</h1>
        <p className="mx-auto mt-4 max-w-[46ch] text-base leading-relaxed text-muted-foreground">
          {t('notFoundDescription')}
        </p>
        <Button asChild size="lg" className="mt-8">
          <Link href="/">{t('backToHome')}</Link>
        </Button>
      </div>
    </FocusShell>
  );
}
