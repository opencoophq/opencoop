'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type OAuthConfirmStatus = 'loading' | 'ready' | 'working' | 'cancelled' | 'failed';

export interface OAuthConfirmDeps {
  searchParams: { get(name: string): string | null };
  /** POST /auth/oauth/relay/ticket. */
  describe: (ticket: string) => Promise<{ host: string; email: string | null }>;
  /** POST /auth/oauth/relay/confirm. */
  confirm: (ticket: string) => Promise<{ redirectUrl: string }>;
  /** POST /auth/oauth/relay/cancel. */
  cancel: (ticket: string) => Promise<unknown>;
  /** Full-page navigation to the coop host. */
  navigate: (url: string) => void;
  /** Drops the ticket from the address bar. */
  stripQuery: () => void;
}

/**
 * The /oauth-confirm logic (CD-7), platform host only. A relayed Google or Apple login
 * stops here: the user sees which coop host the login goes to, and as which email, and
 * must click to continue. Only the click asks the API to log the user in and mint the
 * one-time code. Cancel uses the ticket up.
 *
 * The ticket is read once and kept in a ref, then removed from the address bar.
 */
export function useOAuthConfirm(deps: OAuthConfirmDeps) {
  const [status, setStatus] = useState<OAuthConfirmStatus>('loading');
  const [info, setInfo] = useState<{ host: string; email: string | null } | null>(null);
  const ticket = useRef<string | null>(null);
  const started = useRef(false);
  const depsRef = useRef(deps);
  // Handlers read the latest deps; refs are written outside render.
  useEffect(() => {
    depsRef.current = deps;
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const { searchParams, describe, stripQuery } = depsRef.current;
    ticket.current = searchParams.get('ticket');
    stripQuery();
    if (!ticket.current) {
      setStatus('failed');
      return;
    }
    describe(ticket.current)
      .then((described) => {
        setInfo(described);
        setStatus('ready');
      })
      .catch(() => setStatus('failed'));
  }, []);

  const onConfirm = useCallback(() => {
    const current = ticket.current;
    if (!current) return;
    ticket.current = null;
    setStatus('working');
    depsRef.current
      .confirm(current)
      .then(({ redirectUrl }) => {
        if (typeof redirectUrl !== 'string' || !redirectUrl.startsWith('https://')) {
          throw new Error('unexpected redirect');
        }
        depsRef.current.navigate(redirectUrl);
      })
      .catch(() => setStatus('failed'));
  }, []);

  const onCancel = useCallback(() => {
    const current = ticket.current;
    ticket.current = null;
    setStatus('cancelled');
    if (current) depsRef.current.cancel(current).catch(() => undefined);
  }, []);

  return { status, info, onConfirm, onCancel };
}
