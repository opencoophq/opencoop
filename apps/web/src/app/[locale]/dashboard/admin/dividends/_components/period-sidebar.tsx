'use client';

import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { SidebarSlot } from '@/components/app/shell-context';
import { StatusPill, statusTone } from '@/components/app/primitives';

export type PeriodStatus = 'DRAFT' | 'CALCULATED' | 'PAID';

export interface SidebarPeriod {
  id: string;
  name: string;
  year: number;
  status: PeriodStatus;
}

/**
 * Sidebar list of dividend periods with a status pill each (DESIGN.md 4.2). Newest year first.
 * `onAdd` shows the add action under the list (list page only).
 */
export function PeriodSidebar({
  periods,
  activeId,
  onAdd,
}: {
  periods: SidebarPeriod[];
  activeId?: string;
  onAdd?: () => void;
}) {
  const t = useTranslations();
  const sorted = [...periods].sort((a, b) => (b.year || 0) - (a.year || 0));

  return (
    <SidebarSlot>
      <div className="oc-side-group" data-testid="dividend-period-sidebar">
        <div className="oc-side-label">{t('appShell.dividends.periods')}</div>
        {sorted.map((p) => (
          <Link
            key={p.id}
            href={`/dashboard/admin/dividends/${p.id}`}
            className={'oc-side-item' + (p.id === activeId ? ' is-on' : '')}
            aria-current={p.id === activeId ? 'page' : undefined}
          >
            <span>{p.name}</span>
            <StatusPill tone={statusTone(p.status)} small>
              {t(`admin.dividends.${p.status.toLowerCase()}`)}
            </StatusPill>
          </Link>
        ))}
        {onAdd && (
          <button type="button" className="oc-side-item font-semibold" onClick={onAdd}>
            <span className="inline-flex items-center gap-2">
              <Plus className="h-4 w-4" aria-hidden />
              {t('admin.dividends.addPeriod')}
            </span>
          </button>
        )}
      </div>
    </SidebarSlot>
  );
}
