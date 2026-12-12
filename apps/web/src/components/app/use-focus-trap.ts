'use client';

import { useEffect, useState } from 'react';

/** Marks the panel while it is modal; global shortcuts stand down while one is marked. */
export const MODAL_PANEL_ATTR = 'data-oc-modal';

/** True while the tablet drawer or the responsive inspector is open as a modal panel. */
export function modalPanelOpen(): boolean {
  return typeof document !== 'undefined' && !!document.querySelector(`[${MODAL_PANEL_ATTR}]`);
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[hidden],[inert],[aria-hidden="true"]'),
  );
}

/**
 * Modal keyboard handling for a panel that is not a Radix dialog (the tablet sidebar drawer,
 * the inspector slide-over and sheet). While `active`: focus moves into the panel, Tab and
 * Shift+Tab stay inside it, and on deactivation focus returns to where it was. The panel is
 * marked (MODAL_PANEL_ATTR) so the app's global shortcuts (J/K, Cmd+K, G jumps, [, Shift+T, ?)
 * cannot act behind it. Esc is the owner's job (it already closes these panels).
 */
export function useFocusTrap(container: HTMLElement | null, active: boolean) {
  useEffect(() => {
    if (!active || !container) return;
    const previous = document.activeElement as HTMLElement | null;
    container.setAttribute(MODAL_PANEL_ATTR, '');

    if (!container.contains(document.activeElement)) {
      const first = focusables(container)[0];
      if (first) first.focus();
      else {
        if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
        container.focus();
      }
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      // A Radix dialog on top (palette, confirm) keeps its own trap.
      if (document.querySelector('[role="dialog"]')) return;
      const items = focusables(container);
      if (items.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement as HTMLElement | null;
      if (!current || !container.contains(current)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && current === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      container.removeAttribute(MODAL_PANEL_ATTR);
      if (previous && previous.isConnected && previous !== document.body) previous.focus();
    };
  }, [container, active]);
}

/** True while the media query matches; false on the server and before mount. */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const sync = () => setMatches(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, [query]);
  return matches;
}
