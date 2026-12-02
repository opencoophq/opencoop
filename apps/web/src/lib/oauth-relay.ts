/**
 * Browser half of the OAuth relay for coop hosts (CD-7, #329).
 *
 * On a coop host (custom domain or alias) the Google / Apple button starts the login
 * with `relay=1` and a challenge: the SHA-256 of a random verifier that stays in this
 * tab's sessionStorage. The central callback on the platform host sends the browser
 * back here with a one-time code, and /oauth-callback redeems it with the verifier.
 * A code that leaks from a URL is useless without the verifier.
 *
 * On the platform host nothing changes: the button URL is the same as before.
 */
import { classifyRequestHost } from '@opencoop/shared';

export const RELAY_VERIFIER_KEY = 'oauthRelayVerifier';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type CryptoLike = Pick<globalThis.Crypto, 'getRandomValues'> & {
  subtle: Pick<SubtleCrypto, 'digest'>;
};

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** True when the page runs on a possible coop host, not on the platform or localhost. */
export function isCoopBrowserHost(host: string | undefined | null): boolean {
  return classifyRequestHost(host ?? null).kind === 'tenant';
}

export interface OAuthStartOptions {
  apiUrl: string | undefined;
  mode?: 'login' | 'prefill';
  redirectPath?: string;
  host?: string | null;
  storage?: Storage;
  cryptoImpl?: CryptoLike;
}

/** The start URL for a provider button. Async because the challenge is a SHA-256. */
export async function buildOAuthStartUrl(
  provider: 'google' | 'apple',
  { apiUrl, mode, redirectPath, host, storage, cryptoImpl }: OAuthStartOptions,
): Promise<string> {
  const base = `${apiUrl}/auth/${provider}`;
  const params = new URLSearchParams();
  if (mode === 'prefill' && redirectPath) {
    params.set('mode', 'prefill');
    params.set('redirect', redirectPath);
  }
  if (isCoopBrowserHost(host) && storage && cryptoImpl) {
    const verifier = base64Url(cryptoImpl.getRandomValues(new Uint8Array(32)));
    // The verifier is base64url, so ASCII: one byte per character.
    const bytes = Uint8Array.from(verifier, (char) => char.charCodeAt(0));
    const digest = await cryptoImpl.subtle.digest('SHA-256', bytes);
    storage.setItem(RELAY_VERIFIER_KEY, verifier);
    params.set('relay', '1');
    params.set('challenge', base64Url(new Uint8Array(digest)));
  }
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

/** Reads and removes the verifier, so a second redeem in this tab has none. */
export function takeRelayVerifier(
  storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined,
): string | null {
  if (!storage) return null;
  const verifier = storage.getItem(RELAY_VERIFIER_KEY);
  storage.removeItem(RELAY_VERIFIER_KEY);
  return verifier;
}
