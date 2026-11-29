import { createHash, createHmac, generateKeyPairSync, sign, KeyObject } from 'crypto';
import {
  PONTO_WEBHOOK_ISSUER,
  PontoWebhookKeysUnavailableError,
  PontoWebhookVerifier,
} from './ponto-webhook.verifier';
import { PontoClient, PontoWebhookJwk } from './ponto.client';
import { PontoRedisStore } from './ponto-redis.store';

const APP_ID = 'test-application-id';

function b64url(value: object | Buffer): string {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  return buf.toString('base64url');
}

function makeKey(kid: string): { privateKey: KeyObject; jwk: PontoWebhookJwk } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const exported = publicKey.export({ format: 'jwk' }) as { n: string; e: string; kty: string };
  return {
    privateKey,
    jwk: { kid, kty: 'RSA', n: exported.n, e: exported.e, alg: 'RS512', use: 'sig' },
  };
}

const keyA = makeKey('kid-a');
const keyB = makeKey('kid-b');

const body = Buffer.from(
  JSON.stringify({ data: { id: 'evt-1', type: 'pontoConnect.account.transactionsCreated' } }),
);
const bodyDigest = createHash('sha512').update(body).digest('base64');

function signJwt(
  overrides: { header?: Record<string, unknown>; claims?: Record<string, unknown> } = {},
  privateKey: KeyObject = keyA.privateKey,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS512', kid: 'kid-a', typ: 'JWT', ...overrides.header };
  const claims = {
    iss: PONTO_WEBHOOK_ISSUER,
    aud: APP_ID,
    iat: now,
    exp: now + 300,
    jti: `jti-${Math.random().toString(36).slice(2)}`,
    digest: bodyDigest,
    ...overrides.claims,
  };
  const signingInput = `${b64url(header)}.${b64url(claims)}`;
  const signature = sign('RSA-SHA512', Buffer.from(signingInput), privateKey);
  return `${signingInput}.${b64url(signature)}`;
}

describe('PontoWebhookVerifier', () => {
  let getWebhookKeys: jest.Mock;
  let redis: { setIfAbsent: jest.Mock; deleteIfEquals: jest.Mock; delete: jest.Mock };
  let verifier: PontoWebhookVerifier;

  beforeEach(() => {
    getWebhookKeys = jest.fn().mockResolvedValue([keyA.jwk]);
    redis = {
      setIfAbsent: jest.fn().mockResolvedValue(true),
      deleteIfEquals: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    verifier = new PontoWebhookVerifier(
      { getWebhookKeys } as unknown as PontoClient,
      redis as unknown as PontoRedisStore,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('accepts a valid RS512 token and records its jti', async () => {
    const jwt = signJwt({ claims: { jti: 'jti-valid' } });

    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toEqual({
      ok: true,
      duplicate: false,
      jti: 'jti-valid',
    });
    expect(redis.setIfAbsent).toHaveBeenCalledWith(
      'ponto:webhook:jti:jti-valid',
      '1',
      expect.any(Number),
    );
  });

  it('caches keys between calls', async () => {
    await verifier.verify(signJwt(), body, APP_ID);
    await verifier.verify(signJwt(), body, APP_ID);
    expect(getWebhookKeys).toHaveBeenCalledTimes(1);
  });

  it('rejects a tampered signature', async () => {
    const jwt = signJwt();
    const [h, p, s] = jwt.split('.');
    const sig = Buffer.from(s, 'base64url');
    sig[0] ^= 0xff;
    await expect(verifier.verify(`${h}.${p}.${b64url(sig)}`, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects tampered claims', async () => {
    const jwt = signJwt();
    const [h, , s] = jwt.split('.');
    const forged = b64url({
      iss: PONTO_WEBHOOK_ISSUER,
      aud: APP_ID,
      exp: 9e9,
      iat: 0,
      jti: 'x',
      digest: bodyDigest,
    });
    await expect(verifier.verify(`${h}.${forged}.${s}`, body, APP_ID)).resolves.toMatchObject({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects a token signed by a different key under a known kid', async () => {
    const jwt = signJwt({}, keyB.privateKey);
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toMatchObject({
      ok: false,
      reason: 'signature',
    });
  });

  it('rejects an unknown kid after one refetch, and throttles further refetches', async () => {
    jest.useFakeTimers({ now: Date.now() });
    await verifier.verify(signJwt(), body, APP_ID); // warm the cache
    expect(getWebhookKeys).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(61_000);
    const unknown = signJwt({ header: { kid: 'kid-b' } }, keyB.privateKey);
    await expect(verifier.verify(unknown, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'unknown-kid',
    });
    expect(getWebhookKeys).toHaveBeenCalledTimes(2);

    await expect(verifier.verify(unknown, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'unknown-kid',
    });
    expect(getWebhookKeys).toHaveBeenCalledTimes(2);
  });

  it('accepts a rotated key found by the unknown-kid refetch', async () => {
    jest.useFakeTimers({ now: Date.now() });
    await verifier.verify(signJwt(), body, APP_ID);
    getWebhookKeys.mockResolvedValue([keyA.jwk, keyB.jwk]);
    jest.advanceTimersByTime(61_000);

    const rotated = signJwt({ header: { kid: 'kid-b' } }, keyB.privateKey);
    await expect(verifier.verify(rotated, body, APP_ID)).resolves.toMatchObject({
      ok: true,
      duplicate: false,
    });
  });

  it('rejects alg HS256 even when the HMAC is valid over the public modulus', async () => {
    const header = b64url({ alg: 'HS256', kid: 'kid-a' });
    const claims = b64url({
      iss: PONTO_WEBHOOK_ISSUER,
      aud: APP_ID,
      exp: 9e9,
      iat: 0,
      jti: 'x',
      digest: bodyDigest,
    });
    const mac = createHmac('sha256', keyA.jwk.n).update(`${header}.${claims}`).digest('base64url');
    await expect(verifier.verify(`${header}.${claims}.${mac}`, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'alg',
    });
  });

  it('rejects alg none', async () => {
    const header = b64url({ alg: 'none', kid: 'kid-a' });
    const claims = b64url({
      iss: PONTO_WEBHOOK_ISSUER,
      aud: APP_ID,
      exp: 9e9,
      iat: 0,
      jti: 'x',
      digest: bodyDigest,
    });
    await expect(verifier.verify(`${header}.${claims}.x`, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'alg',
    });
    await expect(verifier.verify(`${header}.${claims}.`, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('rejects an expired token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const jwt = signJwt({ claims: { iat: now - 600, exp: now - 60 } });
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toEqual({ ok: false, reason: 'exp' });
  });

  it('rejects a token issued in the future', async () => {
    const now = Math.floor(Date.now() / 1000);
    const jwt = signJwt({ claims: { iat: now + 120, exp: now + 600 } });
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toEqual({ ok: false, reason: 'iat' });
  });

  it('rejects the wrong audience', async () => {
    const jwt = signJwt({ claims: { aud: 'another-application' } });
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toEqual({ ok: false, reason: 'aud' });
  });

  it('rejects the wrong issuer', async () => {
    const jwt = signJwt({ claims: { iss: 'https://evil.example.com' } });
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toEqual({ ok: false, reason: 'iss' });
  });

  it('rejects a body that does not match the digest', async () => {
    const jwt = signJwt();
    const otherBody = Buffer.from(body.toString().replace('evt-1', 'evt-2'));
    await expect(verifier.verify(jwt, otherBody, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'digest',
    });
  });

  it('rejects a missing or malformed signature header', async () => {
    await expect(verifier.verify(undefined, body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'missing-signature',
    });
    await expect(verifier.verify('not-a-jwt', body, APP_ID)).resolves.toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('reports a replayed jti as a duplicate', async () => {
    redis.setIfAbsent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const jwt = signJwt({ claims: { jti: 'jti-replay' } });

    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toMatchObject({
      ok: true,
      duplicate: false,
    });
    await expect(verifier.verify(jwt, body, APP_ID)).resolves.toMatchObject({
      ok: true,
      duplicate: true,
    });
  });

  it('fails open when Redis is down', async () => {
    redis.setIfAbsent.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(verifier.verify(signJwt(), body, APP_ID)).resolves.toMatchObject({
      ok: true,
      duplicate: false,
    });
  });

  it('releases a jti so a retry of the same JWT is processed', async () => {
    await verifier.releaseReplayMarker('jti-retry');
    expect(redis.delete).toHaveBeenCalledWith('ponto:webhook:jti:jti-retry');
  });

  it('swallows a Redis error while releasing a jti', async () => {
    redis.delete.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(verifier.releaseReplayMarker('jti-retry')).resolves.toBeUndefined();
  });

  it('fetches an empty key set at most once a minute', async () => {
    jest.useFakeTimers({ now: Date.now() });
    getWebhookKeys.mockResolvedValue([]);

    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
    expect(getWebhookKeys).toHaveBeenCalledTimes(1);

    getWebhookKeys.mockResolvedValue([keyA.jwk]);
    jest.advanceTimersByTime(61_000);
    await expect(verifier.verify(signJwt(), body, APP_ID)).resolves.toMatchObject({ ok: true });
    expect(getWebhookKeys).toHaveBeenCalledTimes(2);
  });

  it('retries a failed key fetch at most once a minute', async () => {
    jest.useFakeTimers({ now: Date.now() });
    getWebhookKeys.mockRejectedValue(new Error('timeout'));

    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
    expect(getWebhookKeys).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(61_000);
    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
    expect(getWebhookKeys).toHaveBeenCalledTimes(2);
  });

  it('keeps using cached keys when the hourly refresh fails', async () => {
    jest.useFakeTimers({ now: Date.now() });
    await verifier.verify(signJwt(), body, APP_ID);
    getWebhookKeys.mockRejectedValue(new Error('timeout'));
    jest.advanceTimersByTime(61 * 60_000);

    await expect(verifier.verify(signJwt(), body, APP_ID)).resolves.toMatchObject({ ok: true });
    await expect(verifier.verify(signJwt(), body, APP_ID)).resolves.toMatchObject({ ok: true });
    expect(getWebhookKeys).toHaveBeenCalledTimes(2);
  });

  it('throws PontoWebhookKeysUnavailableError when no keys can be fetched', async () => {
    getWebhookKeys.mockRejectedValue(new Error('mTLS missing'));
    await expect(verifier.verify(signJwt(), body, APP_ID)).rejects.toBeInstanceOf(
      PontoWebhookKeysUnavailableError,
    );
  });
});
