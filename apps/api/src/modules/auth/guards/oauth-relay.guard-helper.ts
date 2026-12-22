import type { OAuthProvider, OAuthRelayService, RelayState } from '../oauth-relay.service';

/** Request field for a relay state that passed every check on the callback. */
export const RELAY_STATE_REQUEST_KEY = 'oauthRelay';
/** Request field for the state minted on the start route. */
const RELAY_START_REQUEST_KEY = 'oauthRelayStart';

type RelayRequest = {
  path?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  [RELAY_STATE_REQUEST_KEY]?: RelayState;
  [RELAY_START_REQUEST_KEY]?: string;
};

/**
 * OAuth relay part of the Google and Apple guards (CD-7, #329). Runs before passport.
 * With CUSTOM_DOMAINS_ENABLED off it does nothing.
 *
 * - Start route with `relay=1`: mints a signed state for the request host. The Host
 *   header must resolve to a coop, or the login is refused.
 * - Callback with a relay state: checks it, uses it up and re-checks its host before
 *   passport exchanges the provider code. A legacy (JSON) state passes on untouched.
 */
export async function prepareOAuthRelay(
  relay: OAuthRelayService,
  req: RelayRequest,
  provider: OAuthProvider,
): Promise<void> {
  if (!relay.isEnabled()) return;

  if (typeof req.path === 'string' && req.path.endsWith('/callback')) {
    const raw = req.body?.state ?? req.query?.state;
    if (!relay.isRelayState(raw)) return;
    const state = relay.verifyState(raw, provider);
    await relay.consumeState(state);
    req[RELAY_STATE_REQUEST_KEY] = state;
    return;
  }

  if (req.query?.relay !== '1') return;
  const prefill = req.query.mode === 'prefill' ? req.query.redirect : undefined;
  req[RELAY_START_REQUEST_KEY] = await relay.createState(
    provider,
    req.headers?.host,
    req.query.challenge,
    prefill,
  );
}

/** Passport `authenticate` options: the relay state when one was minted, else the legacy prefill state. */
export function oauthAuthenticateOptions(req: RelayRequest): { state?: string } {
  const relayState = req[RELAY_START_REQUEST_KEY];
  if (relayState) return { state: relayState };
  if (req.query?.mode === 'prefill' && req.query.redirect) {
    return { state: JSON.stringify({ mode: 'prefill', redirect: req.query.redirect }) };
  }
  return {};
}

/** The relay state that passed every check on this callback, if any. */
export function verifiedRelayState(req: unknown): RelayState | undefined {
  return (req as RelayRequest | undefined)?.[RELAY_STATE_REQUEST_KEY];
}
