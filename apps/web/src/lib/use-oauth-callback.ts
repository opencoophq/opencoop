'use client';

import { useEffect, useRef, useState } from 'react';
import { isCoopBrowserHost, takeRelayVerifier } from './oauth-relay';

export type OAuthResult = {
  accessToken?: string;
  refreshToken?: string;
  user?: Record<string, unknown>;
  requiresMfa?: boolean;
  mfaToken?: string;
};

export type OAuthSession = {
  accessToken: string;
  refreshToken?: string;
  user: Record<string, unknown>;
};

export interface OAuthCallbackDeps {
  searchParams: { get(name: string): string | null };
  /** `window.location.host`. */
  host: string;
  storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined;
  /** POST /auth/oauth/relay/exchange. */
  exchange: (code: string, verifier: string) => Promise<OAuthResult | undefined>;
  onSession: (session: OAuthSession) => void;
  /** Drops the query (the one-time code) from the address bar. */
  stripQuery: () => void;
}

/**
 * The /oauth-callback logic. It runs once per page load, guarded by a ref: stripping the
 * code from the address bar changes `useSearchParams`, and a re-run must not cancel or
 * repeat a redeem that already issued tokens. The code is stripped before the redeem
 * starts, never after `onSession` (which navigates).
 *
 * - `?relay=<code>` (CD-7): redeem the one-time code with this tab's verifier. Without a
 *   verifier the code is still sent, so the server uses it up, and the login fails.
 * - On a coop host only `relay` is accepted. `data` and `mfaToken` are platform-only:
 *   anyone can build such a link, and on a coop host it would log the visitor into the
 *   sender's session.
 * - On the platform host `data` and `mfaToken` work as before.
 */
export function useOAuthCallback(deps: OAuthCallbackDeps): {
  mfaToken: string | null;
  failed: boolean;
} {
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const depsRef = useRef(deps);
  // Handlers read the latest deps; refs are written outside render.
  useEffect(() => {
    depsRef.current = deps;
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const { searchParams, host, storage, exchange, onSession, stripQuery } = depsRef.current;

    const accept = (result: OAuthResult | undefined): void => {
      if (result?.requiresMfa && result.mfaToken) {
        setMfaToken(result.mfaToken);
      } else if (result?.accessToken && result.user) {
        onSession({
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          user: result.user,
        });
      } else {
        setFailed(true);
      }
    };

    const relayCode = searchParams.get('relay');
    if (relayCode) {
      // Strip the code now, before any navigation. Next 15 turns a replaceState into a
      // history restore that drops a router.push still in flight, so stripping after
      // onSession would leave the user on this page.
      stripQuery();
      const verifier = takeRelayVerifier(storage) ?? '';
      exchange(relayCode, verifier)
        .then((result) => (verifier ? accept(result) : setFailed(true)))
        .catch(() => setFailed(true));
      return;
    }

    if (isCoopBrowserHost(host)) {
      setFailed(true);
      return;
    }

    const mfaTokenParam = searchParams.get('mfaToken');
    if (mfaTokenParam) {
      setMfaToken(mfaTokenParam);
      return;
    }
    const dataParam = searchParams.get('data');
    if (!dataParam) {
      setFailed(true);
      return;
    }
    try {
      accept(JSON.parse(decodeURIComponent(dataParam)));
    } catch {
      setFailed(true);
    }
  }, []);

  return { mfaToken, failed };
}
