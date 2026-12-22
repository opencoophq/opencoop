'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PLAN_LIMIT_EVENT, type PlanLimitInfo } from '@/lib/plan-limit';

/**
 * Listens for the window event api() fires on a 403 PLAN_LIMIT answer and shows
 * a translated message with an upgrade button. Mounted once in the dashboard layout.
 */
export function PlanLimitDialog() {
  const t = useTranslations('admin.billing.planLimit');
  const [info, setInfo] = useState<PlanLimitInfo | null>(null);

  useEffect(() => {
    const onLimit = (event: Event) => setInfo((event as CustomEvent<PlanLimitInfo>).detail);
    window.addEventListener(PLAN_LIMIT_EVENT, onLimit);
    return () => window.removeEventListener(PLAN_LIMIT_EVENT, onLimit);
  }, []);

  return (
    <Dialog open={info !== null} onOpenChange={(open) => !open && setInfo(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {info ? t(info.feature, { limit: info.limit ?? 1 }) : ''}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setInfo(null)}>
            {t('close')}
          </Button>
          <Link href="/dashboard/admin/billing" onClick={() => setInfo(null)}>
            <Button className="w-full sm:w-auto">{t('upgrade')}</Button>
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
