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
  /** Extra platform hosts (the FRONTEND_URL host), from `usePlatformHosts`. */
  platformHosts?: readonly string[];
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
 * The first strip can run before Next's app router has patched `history.replaceState`
 * during hydration, so the router can still hold the old URL and later write `?relay=`
 * back. So the code is stripped once more on the next macrotask, and again on every
 * outcome that keeps the user on this page (failure, MFA). That repeat strip does nothing
 * once `onSession` has started a navigation, and it never reads the code or redeems it.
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
    const { searchParams, host, platformHosts, storage, exchange, onSession, stripQuery } =
      depsRef.current;

    const relayCode = searchParams.get('relay');
    // Set just before onSession: from then on a replaceState would drop the navigation.
    let navigating = false;
    // Relay only: strip the code again, unless a navigation has started.
    const restrip = (): void => {
      if (relayCode && !navigating) stripQuery();
    };
    const fail = (): void => {
      setFailed(true);
      restrip();
    };

    const accept = (result: OAuthResult | undefined): void => {
      if (result?.requiresMfa && result.mfaToken) {
        setMfaToken(result.mfaToken);
        restrip();
      } else if (result?.accessToken && result.user) {
        navigating = true;
        onSession({
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          user: result.user,
        });
      } else {
        fail();
      }
    };

    if (relayCode) {
      // Strip the code now, before any navigation. Next 15 turns a replaceState into a
      // history restore that drops a router.push still in flight, so stripping after
      // onSession would leave the user on this page.
      stripQuery();
      // Once more after hydration (see the doc comment). The timer is not cleared on
      // cleanup: in strict mode the effect re-runs, the ref stops it, and nothing would
      // schedule the strip again.
      setTimeout(restrip, 0);
      const verifier = takeRelayVerifier(storage) ?? '';
      exchange(relayCode, verifier)
        .then((result) => (verifier ? accept(result) : fail()))
        .catch(fail);
      return;
    }

    if (isCoopBrowserHost(host, platformHosts)) {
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
