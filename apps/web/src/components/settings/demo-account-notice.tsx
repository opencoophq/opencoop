'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { api } from '@/lib/api';

/**
 * Whether the signed-in user is a shared demo login. The API decides (`isDemo` on
 * `/auth/me`) and refuses credential changes with 403 DEMO_ACCOUNT_READ_ONLY either way;
 * this only lets the screens disable those controls. False until the profile loads, and on
 * any error.
 */
export function useIsDemoAccount(): boolean {
  const [isDemo, setIsDemo] = useState(false);
  useEffect(() => {
    let active = true;
    api<{ isDemo?: boolean }>('/auth/me')
      .then((res) => {
        if (active) setIsDemo(res?.isDemo === true);
      })
      .catch(() => {
        /* fire-and-forget: the API still refuses demo credential changes */
      });
    return () => {
      active = false;
    };
  }, []);
  return isDemo;
}

/** The short explanation shown above credential controls a demo account cannot use. */
export function DemoAccountNotice() {
  const t = useTranslations('demoAccount');
  return (
    <Alert data-testid="demo-account-notice">
      <AlertDescription>{t('readOnly')}</AlertDescription>
    </Alert>
  );
}
