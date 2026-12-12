'use client';

import { useEffect } from 'react';
import { modalPanelOpen } from './use-focus-trap';

/**
 * J / K and arrow keys move the selected row of an inspector table (DESIGN.md 8); the
 * inspector follows the selection without animation. Ignored while typing or with a dialog
 * or menu open. Enter on a focused row is handled by the row itself (rowProps).
 */
export function useRowKeys<T>(
  rows: T[],
  selectedIndex: number,
  select: (index: number) => void,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled || rows.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // A modal drawer or inspector is open: rows behind it stay put.
      if (modalPanelOpen()) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ||
          el.closest('[role="dialog"],[role="menu"],[role="listbox"]'))
      ) {
        return;
      }
      // Arrows only move rows while a row has focus, so they still scroll the page otherwise.
      const onRow = !!el?.hasAttribute?.('data-inspect-row');
      const down = e.key === 'j' || (onRow && e.key === 'ArrowDown');
      const up = e.key === 'k' || (onRow && e.key === 'ArrowUp');
      if (!down && !up) return;
      e.preventDefault();
      const next =
        selectedIndex < 0
          ? 0
          : Math.min(rows.length - 1, Math.max(0, selectedIndex + (down ? 1 : -1)));
      select(next);
      visibleRow(next)?.focus({ preventScroll: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, selectedIndex, select, enabled]);
}

/**
 * The rendered row with this index. A page can render the same rows twice (desktop table and
 * phone list, one of them hidden by CSS), so the first match in the DOM may be hidden.
 */
export function visibleRow(index: number, root: ParentNode = document): HTMLElement | null {
  const rows = root.querySelectorAll<HTMLElement>(`[data-inspect-row][data-row-index="${index}"]`);
  return Array.from(rows).find((row) => row.getClientRects().length > 0) ?? null;
}

/**
 * Props for a selectable table row or phone list row: focusable, aria-selected, click and
 * Enter open the inspector. Clicks on links and buttons inside the row keep their own action.
 */
export function rowProps(index: number, selected: boolean, open: (index: number) => void) {
  return {
    'data-inspect-row': '',
    'data-row-index': index,
    tabIndex: 0,
    'aria-selected': selected,
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('a,button,input,select,textarea,label')) return;
      open(index);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && e.target === e.currentTarget) {
        e.preventDefault();
        open(index);
      }
    },
  } as const;
}
