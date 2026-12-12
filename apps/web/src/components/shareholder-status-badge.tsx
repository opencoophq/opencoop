'use client';

import { useTranslations } from 'next-intl';
import { StatusPill, statusTone } from '@/components/app/primitives';

export type ShareholderStatus = 'PENDING' | 'ACTIVE' | 'INACTIVE';

interface ShareholderStatusBadgeProps {
  status: ShareholderStatus;
}

/** Shareholder status as a pill: Actief ok, In behandeling warn, Inactief neutral (by enum). */
export function ShareholderStatusBadge({ status }: ShareholderStatusBadgeProps) {
  const t = useTranslations();
  return <StatusPill tone={statusTone(status)}>{t(`shareholder.statuses.${status}`)}</StatusPill>;
}
