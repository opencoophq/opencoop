'use client';

import { Fragment, type ReactNode } from 'react';
import { useAdmin } from '@/contexts/admin-context';

/**
 * Mounts its children once per selected coop. A page whose state all belongs to one coop
 * (rows, candidates, selection, filters, optimistic changes) starts from empty state after a
 * coop switch, so nothing loaded for coop A can show under coop B, also when B fails to load.
 * The old instance unmounts first, so its cleanup (for example flushing pending writes) runs.
 */
export function CoopScoped({ children }: { children: ReactNode }) {
  const { selectedCoop } = useAdmin();
  return <Fragment key={selectedCoop?.id ?? 'none'}>{children}</Fragment>;
}
