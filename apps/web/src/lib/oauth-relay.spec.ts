import { webcrypto } from 'crypto';
import { createHash } from 'crypto';
import {
  buildOAuthStartUrl,
  isCoopBrowserHost,
  RELAY_VERIFIER_KEY,
  takeRelayVerifier,
} from './oauth-relay';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const cryptoImpl = webcrypto as unknown as Crypto;

describe('isCoopBrowserHost', () => {
  it.each([
    ['opencoop.be', false],
    ['acc.opencoop.be', false],
    ['localhost:3002', false],
    ['127.0.0.1:3002', false],
    ['leden.bronsgroen.be', true],
    ['bronsgroen.opencoop.be', true],
    [null, false],
    ['', false],
  ])('%p -> %p', (host, expected) => {
    expect(isCoopBrowserHost(host)).toBe(expected);
  });

  describe('with extra platform hosts (the FRONTEND_URL host)', () => {
    const extras = ['staging.example.org'];

    it('treats the extra host as platform, also with a port', () => {
      expect(isCoopBrowserHost('staging.example.org', extras)).toBe(false);
      expect(isCoopBrowserHost('staging.example.org:8443', extras)).toBe(false);
    });

    it('without the extras the same host is a coop host', () => {
      expect(isCoopBrowserHost('staging.example.org', [])).toBe(true);
      expect(isCoopBrowserHost('staging.example.org')).toBe(true);
    });

    it.each(['opencoop.be', 'acc.opencoop.be', 'localhost:3002'])(
      'default host %p stays platform',
      (host) => {
        expect(isCoopBrowserHost(host, extras)).toBe(false);
      },
    );

    it('a real coop host stays a coop host', () => {
      expect(isCoopBrowserHost('leden.bronsgroen.be', extras)).toBe(true);
    });
  });
});

describe('buildOAuthStartUrl', () => {
  it('on the platform host the URL is the same as before and nothing is stored', async () => {
    const storage = memoryStorage();
    const opts = { apiUrl: '/api', host: 'opencoop.be', storage, cryptoImpl };
    await expect(buildOAuthStartUrl('google', opts)).resolves.toBe('/api/auth/google');
    await expect(
      buildOAuthStartUrl('apple', { ...opts, mode: 'prefill', redirectPath: '/demo/register' }),
    ).resolves.toBe('/api/auth/apple?mode=prefill&redirect=%2Fdemo%2Fregister');
    expect(storage.data.size).toBe(0);
  });

  it('on a coop host it adds relay=1 and the SHA-256 challenge of a stored verifier', async () => {
    const storage = memoryStorage();
    const url = await buildOAuthStartUrl('google', {
      apiUrl: '/api',
      host: 'leden.bronsgroen.be',
      storage,
      cryptoImpl,
    });
    const params = new URL(url, 'https://leden.bronsgroen.be').searchParams;
    const verifier = storage.data.get(RELAY_VERIFIER_KEY) as string;
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('relay')).toBe('1');
    expect(params.get('challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(url).not.toContain(verifier);
  });

  it('on an extra platform host it adds no relay and stores no verifier', async () => {
    const storage = memoryStorage();
    const url = await buildOAuthStartUrl('google', {
      apiUrl: '/api',
      host: 'staging.example.org',
      platformHosts: ['staging.example.org'],
      storage,
      cryptoImpl,
    });
    expect(url).toBe('/api/auth/google');
    expect(storage.data.size).toBe(0);
  });

  it('a new login gets a new verifier', async () => {
    const storage = memoryStorage();
    const opts = { apiUrl: '/api', host: 'leden.bronsgroen.be', storage, cryptoImpl };
    await buildOAuthStartUrl('google', opts);
    const first = storage.data.get(RELAY_VERIFIER_KEY);
    await buildOAuthStartUrl('google', opts);
    expect(storage.data.get(RELAY_VERIFIER_KEY)).not.toBe(first);
  });
});

describe('takeRelayVerifier', () => {
  it('returns the verifier once', () => {
    const storage = memoryStorage();
    storage.setItem(RELAY_VERIFIER_KEY, 'v1');
    expect(takeRelayVerifier(storage)).toBe('v1');
    expect(takeRelayVerifier(storage)).toBeNull();
  });

  it('is null without storage', () => {
    expect(takeRelayVerifier(undefined)).toBeNull();
  });
});
