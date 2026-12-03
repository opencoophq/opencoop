jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('./strategies/apple-login.config', () => ({
  ...jest.requireActual('./strategies/apple-login.config'),
  isAppleLoginEnabled: () => true,
}));

import 'reflect-metadata';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, createHmac } from 'crypto';
import { request as httpRequest } from 'http';
import passport = require('passport');
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmancipationService } from './emancipation.service';
import { OAuthCallbackExceptionFilter } from './filters/oauth-callback.filter';
import { AppleAuthGuard } from './guards/apple-auth.guard';
import { GoogleAuthGuard } from './guards/google-auth.guard';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { OAuthRelayService, RELAY_STATE_PREFIX } from './oauth-relay.service';
import { OAuthService } from './oauth.service';
import { RedisService } from './redis.service';
import { HostSessionScopeService, PLATFORM_ROLE_ON_TENANT_HOST } from './host-session-scope';
import { RequestHostService } from '../hosts/request-host.service';
import { TokenService } from './token.service';
import { WebAuthnService } from './webauthn.service';

/**
 * API-level tests for the OAuth relay (CD-7, #329). Real controller, guards, exception
 * filter and relay service over HTTP; Google and Apple are fake passport strategies, and
 * Redis, the host resolver and Prisma are in-memory. No network call leaves the test.
 */

const PLATFORM = 'opencoop.be';
const ALPHA = 'leden.alpha.be';
const ALPHA_ALIAS = 'alpha.opencoop.be';
const BETA = 'leden.beta.be';
const JWT_SECRET = 'test-jwt-secret-0123456789abcdef0123456789';
const VERIFIER = 'v'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const ACCESS_TOKEN = 'access-token-SECRET-xyz';
const REFRESH_TOKEN = 'refresh-token-SECRET-xyz';
const ENV_KEYS = ['CUSTOM_DOMAINS_ENABLED', 'FRONTEND_URL', 'JWT_SECRET'] as const;

/** Provider calls the fake strategies saw on callback, by provider code. */
const providerExchanges: string[] = [];

/** A passport strategy that behaves like Google/Apple without the network. */
class FakeProviderStrategy extends (passport as any).Strategy {
  constructor(
    readonly name: string,
    private readonly profile: Record<string, string>,
  ) {
    super();
  }

  authenticate(req: any, options: { state?: string }) {
    const code = req.query?.code ?? req.body?.code;
    if (!code) {
      const state = options?.state ? `?state=${encodeURIComponent(options.state)}` : '';
      return (this as any).redirect(`https://provider.test/authorize${state}`);
    }
    providerExchanges.push(code);
    if (code === 'noemail') {
      const { email: _email, ...withoutEmail } = this.profile;
      return (this as any).success(withoutEmail);
    }
    if (code !== 'good') {
      return (this as any).error(new Error('Failed to obtain access token'));
    }
    return (this as any).success(this.profile);
  }
}

/** Redis stand-in with TTLs against Date.now, so expiry tests can move the clock. */
class FakeRedis {
  readonly store = new Map<string, { value: string; expiresAt: number }>();

  private live(key: string) {
    const entry = this.store.get(key);
    if (entry && entry.expiresAt <= Date.now()) this.store.delete(key);
    return this.store.get(key);
  }

  async setChallenge(key: string, value: string, ttl: number) {
    this.store.set(key, { value, expiresAt: Date.now() + ttl * 1000 });
  }

  async getChallenge(key: string) {
    const entry = this.live(key);
    this.store.delete(key);
    return entry?.value ?? null;
  }

  async peek(key: string) {
    return this.live(key)?.value ?? null;
  }

  async claimOnce(key: string, ttl: number) {
    if (this.live(key)) return false;
    this.store.set(key, { value: '1', expiresAt: Date.now() + ttl * 1000 });
    return true;
  }
}

interface Reply {
  status: number;
  location: string | null;
  body: any;
}

describe('OAuth relay for coop hosts (API level)', () => {
  let app: INestApplication;
  let port: number;
  const saved: Record<string, string | undefined> = {};
  const redis = new FakeRedis();
  /** host -> coop slug, as the CD-5 resolver would answer. */
  const hostTable = new Map<string, string>();
  const coopIds: Record<string, string> = { alpha: 'coop-alpha', beta: 'coop-beta' };
  const resolver = {
    resolve: jest.fn(async (host: string) => {
      const slug = hostTable.get(host);
      return slug ? { coopSlug: slug, kind: 'custom' as const } : null;
    }),
  };
  const prisma = {
    coop: {
      findUnique: jest.fn(async ({ where }: { where: { slug: string } }) =>
        coopIds[where.slug] ? { id: coopIds[where.slug], slug: where.slug } : null,
      ),
    },
  };
  const oauthService = {
    handleOAuthLogin: jest.fn(async () => ({
      accessToken: ACCESS_TOKEN,
      refreshToken: REFRESH_TOKEN,
      user: { id: 'u1' },
    })),
    resolveOAuthUser: jest.fn(async () => ({ id: 'u1' })),
    findOAuthUserRole: jest.fn(
      async (): Promise<{ role: string } | null> => ({
        role: 'SHAREHOLDER',
      }),
    ),
    issueRelaySession: jest.fn(async ({ userId }: { userId: string }) => ({
      accessToken: ACCESS_TOKEN,
      refreshToken: REFRESH_TOKEN,
      user: { id: userId },
    })),
  };
  let logged: string[] = [];

  function send(
    method: 'GET' | 'POST',
    path: string,
    host: string,
    body?: Record<string, unknown> | string,
    extraHeaders: Record<string, string> = {},
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const payload = typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined;
      const headers: Record<string, string> = { host, ...extraHeaders };
      if (payload) {
        headers['content-type'] = extraHeaders['content-type'] ?? 'application/json';
        headers['content-length'] = String(Buffer.byteLength(payload));
      }
      const req = httpRequest({ host: '127.0.0.1', port, path, method, headers }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let parsed: unknown = raw;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            // redirect bodies are text
          }
          resolve({
            status: res.statusCode ?? 0,
            location: (res.headers.location as string | undefined) ?? null,
            body: parsed,
          });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  /** Starts a relayed login on `host` and returns the state the provider received. */
  async function start(
    provider: 'google' | 'apple',
    host = ALPHA,
    query = `relay=1&challenge=${CHALLENGE}`,
  ): Promise<Reply & { state: string | null }> {
    const reply = await send('GET', `/auth/${provider}?${query}`, host);
    const state =
      reply.location && reply.location.startsWith('https://provider.test/')
        ? new URL(reply.location).searchParams.get('state')
        : null;
    return { ...reply, state };
  }

  function googleCallback(state: string, code = 'good') {
    return send(
      'GET',
      `/auth/google/callback?code=${code}&state=${encodeURIComponent(state)}`,
      PLATFORM,
    );
  }

  function relayCodeFrom(location: string | null): string {
    expect(location).toMatch(
      new RegExp(`^https://${ALPHA.replace(/\./g, '\\.')}/oauth-callback\\?relay=`),
    );
    return new URL(location as string).searchParams.get('relay') as string;
  }

  function exchange(code: string, host = ALPHA, verifier: unknown = VERIFIER) {
    return send('POST', '/auth/oauth/relay/exchange', host, { code, verifier });
  }

  /** The ticket from a callback redirect to the platform confirmation page. */
  function ticketFrom(location: string | null): string {
    expect(location).toMatch(
      new RegExp(`^https://${PLATFORM.replace(/\./g, '\\.')}/oauth-confirm\\?ticket=`),
    );
    return new URL(location as string).searchParams.get('ticket') as string;
  }

  function ticketCall(action: 'ticket' | 'confirm' | 'cancel', ticket: unknown, host = PLATFORM) {
    return send('POST', `/auth/oauth/relay/${action}`, host, { ticket });
  }

  /** Confirms the ticket in a callback redirect and returns the coop host URL. */
  async function confirmFrom(callback: Reply): Promise<string> {
    const reply = await ticketCall('confirm', ticketFrom(callback.location));
    expect(reply.status).toBe(200);
    return reply.body.redirectUrl;
  }

  /** Full happy path up to the redirect back to the coop host. */
  async function relayCode(): Promise<string> {
    const { state } = await start('google');
    const back = await googleCallback(state as string);
    return relayCodeFrom(await confirmFrom(back));
  }

  beforeAll(async () => {
    passport.use(
      new FakeProviderStrategy('google', {
        googleId: 'g1',
        email: 'j@x.com',
        name: 'Jan Peeters',
      }) as any,
    );
    passport.use(
      new FakeProviderStrategy('apple', {
        appleId: 'a1',
        email: 'j@x.com',
        name: 'Jan Peeters',
      }) as any,
    );
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        AppUrlService,
        OAuthRelayService,
        GoogleAuthGuard,
        AppleAuthGuard,
        OAuthCallbackExceptionFilter,
        { provide: RedisService, useValue: redis },
        { provide: HostResolverService, useValue: resolver },
        { provide: PrismaService, useValue: prisma },
        { provide: OAuthService, useValue: oauthService },
        RequestHostService,
        HostSessionScopeService,
        { provide: AuthService, useValue: {} },
        { provide: TokenService, useValue: {} },
        { provide: MfaService, useValue: {} },
        { provide: MagicLinkService, useValue: {} },
        { provide: EmancipationService, useValue: {} },
        { provide: WebAuthnService, useValue: {} },
        { provide: CoopAdminsService, useValue: {} },
        { provide: AuditService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  });

  afterAll(async () => {
    await app.close();
    passport.unuse('google');
    passport.unuse('apple');
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    process.env.FRONTEND_URL = `https://${PLATFORM}`;
    process.env.JWT_SECRET = JWT_SECRET;
    hostTable.clear();
    hostTable.set(ALPHA, 'alpha');
    hostTable.set(ALPHA_ALIAS, 'alpha');
    hostTable.set(BETA, 'beta');
    redis.store.clear();
    providerExchanges.length = 0;
    jest.clearAllMocks();
    logged = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  describe('flag off: identical to today', () => {
    beforeEach(() => {
      delete process.env.CUSTOM_DOMAINS_ENABLED;
    });

    it('start on a coop host sends no state to the provider, even with relay=1', async () => {
      const reply = await start('google');
      expect(reply.location).toBe('https://provider.test/authorize');
    });

    it('callback puts the session in the platform redirect as before', async () => {
      const reply = await send('GET', '/auth/google/callback?code=good', PLATFORM);
      expect(reply.location).toBe(
        `https://${PLATFORM}/oauth-callback?data=${encodeURIComponent(
          JSON.stringify({
            accessToken: ACCESS_TOKEN,
            refreshToken: REFRESH_TOKEN,
            user: { id: 'u1' },
          }),
        )}`,
      );
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it('a relay-looking state is treated like any legacy state (normal platform login)', async () => {
      const reply = await googleCallback(`${RELAY_STATE_PREFIX}anything.sig`);
      expect(reply.location).toMatch(new RegExp(`^https://${PLATFORM}/oauth-callback\\?data=`));
    });

    it('the exchange route answers 404', async () => {
      const reply = await exchange('x'.repeat(43));
      expect(reply.status).toBe(404);
    });

    it('legacy prefill state still works', async () => {
      const state = JSON.stringify({ mode: 'prefill', redirect: '/demo/register' });
      const reply = await googleCallback(state);
      expect(reply.location).toBe(
        `https://${PLATFORM}/demo/register?prefill=1&email=j%40x.com&firstName=Jan&lastName=Peeters`,
      );
    });
  });

  describe('flag on, platform host', () => {
    it('a start without relay=1 is the legacy flow (no state)', async () => {
      const reply = await send('GET', '/auth/google', PLATFORM);
      expect(reply.location).toBe('https://provider.test/authorize');
    });

    it('a legacy callback still lands on the platform with the session', async () => {
      const reply = await send('GET', '/auth/google/callback?code=good', PLATFORM);
      expect(reply.location).toMatch(new RegExp(`^https://${PLATFORM}/oauth-callback\\?data=`));
    });

    it('relay=1 on the platform host is refused (the platform is never a return host)', async () => {
      const reply = await start('google', PLATFORM);
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
    });
  });

  describe('happy path', () => {
    it('Google: coop host -> provider -> central callback -> coop host with a one-time code -> session', async () => {
      const started = await start('google');
      expect(started.state).toMatch(/^ocr1\./);

      const back = await googleCallback(started.state as string);
      const ticket = ticketFrom(back.location);
      expect(back.location).not.toContain('j%40x.com');
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();

      const described = await ticketCall('ticket', ticket);
      expect(described.status).toBe(200);
      expect(described.body).toEqual({ host: ALPHA, email: 'j@x.com' });

      const confirmed = await ticketCall('confirm', ticket);
      expect(confirmed.status).toBe(200);
      const code = relayCodeFrom(confirmed.body.redirectUrl);
      expect(confirmed.body.redirectUrl).not.toContain(ACCESS_TOKEN);
      expect(confirmed.body.redirectUrl).not.toContain(REFRESH_TOKEN);
      expect(oauthService.resolveOAuthUser).toHaveBeenCalledWith(
        'google',
        { providerId: 'g1', email: 'j@x.com', name: 'Jan Peeters' },
        expect.anything(),
        undefined,
      );
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();

      const reply = await exchange(code);
      expect(reply.status).toBe(200);
      expect(reply.body).toEqual({
        accessToken: ACCESS_TOKEN,
        refreshToken: REFRESH_TOKEN,
        user: { id: 'u1' },
      });
      expect(oauthService.issueRelaySession).toHaveBeenCalledWith(
        { userId: 'u1', host: ALPHA, coopId: 'coop-alpha' },
        { coopId: 'coop-alpha', host: ALPHA },
      );
    });

    it('Apple: the POST callback relays the same way', async () => {
      const { state } = await start('apple');
      const back = await send('POST', '/auth/apple/callback', PLATFORM, { code: 'good', state });
      const code = relayCodeFrom(await confirmFrom(back));
      expect(oauthService.resolveOAuthUser).toHaveBeenCalledWith(
        'apple',
        { providerId: 'a1', email: 'j@x.com', name: 'Jan Peeters' },
        expect.anything(),
        undefined,
      );
      expect((await exchange(code)).status).toBe(200);
    });

    it('a port on the Host header is dropped; the return URL is always https on the bare host', async () => {
      const { state } = await start('google', `${ALPHA}:8443`);
      const back = await googleCallback(state as string);
      expect((await confirmFrom(back)).startsWith(`https://${ALPHA}/oauth-callback?relay=`)).toBe(
        true,
      );
    });

    it('X-Forwarded-Host is ignored; only Host decides the return host', async () => {
      const reply = await send(
        'GET',
        `/auth/google?relay=1&challenge=${CHALLENGE}`,
        ALPHA,
        undefined,
        {
          'x-forwarded-host': 'evil.example',
        },
      );
      const state = new URL(reply.location as string).searchParams.get('state') as string;
      const back = await googleCallback(state);
      expect((await confirmFrom(back)).startsWith(`https://${ALPHA}/`)).toBe(true);
    });

    it('prefill: name and email reach the coop host only after confirm, and no code', async () => {
      const { state } = await start(
        'google',
        ALPHA,
        `relay=1&challenge=${CHALLENGE}&mode=prefill&redirect=${encodeURIComponent('/register')}`,
      );
      const back = await googleCallback(state as string);
      expect(back.location).not.toContain('j%40x.com');
      expect(back.location).not.toContain('Jan');
      expect(await confirmFrom(back)).toBe(
        `https://${ALPHA}/register?prefill=1&email=j%40x.com&firstName=Jan&lastName=Peeters`,
      );
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it('prefill: a path with a query and a hash gets the params in its query, before the hash', async () => {
      const { state } = await start(
        'google',
        ALPHA,
        `relay=1&challenge=${CHALLENGE}&mode=prefill&redirect=${encodeURIComponent(
          '/nl/alpha/register?ref=abc&email=old%40y.com#step2',
        )}`,
      );
      const back = await googleCallback(state as string);
      const redirectUrl = await confirmFrom(back);
      expect(redirectUrl.split('?')).toHaveLength(2);
      const parsed = new URL(redirectUrl);
      expect(parsed.protocol).toBe('https:');
      expect(parsed.host).toBe(ALPHA);
      expect(parsed.pathname).toBe('/nl/alpha/register');
      expect(parsed.hash).toBe('#step2');
      expect(parsed.searchParams.get('ref')).toBe('abc');
      expect(parsed.searchParams.get('prefill')).toBe('1');
      expect(parsed.searchParams.getAll('email')).toEqual(['j@x.com']);
      expect(parsed.searchParams.get('firstName')).toBe('Jan');
      expect(parsed.searchParams.get('lastName')).toBe('Peeters');
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();
      expect([...redis.store.keys()].some((key) => key.startsWith('oauth-relay:code:'))).toBe(
        false,
      );
    });
  });

  describe('start: open-redirect and input attempts are refused before the provider', () => {
    it.each([
      ['unknown host', 'evil.example'],
      ['look-alike subdomain', `${ALPHA}.evil.example`],
      ['look-alike suffix', `evil-${ALPHA}`],
      ['userinfo', `${ALPHA}@evil.example`],
      ['backslash', `evil.example\\${ALPHA}`],
      ['scheme in host', `https://${ALPHA}`],
      ['IP literal', '127.0.0.1'],
      ['platform subdomain', `api.${PLATFORM}`],
    ])('%s', async (_label, host) => {
      const reply = await start('google', host);
      expect(reply.state).toBeNull();
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
    });

    it.each([
      ['missing challenge', 'relay=1'],
      ['short challenge', 'relay=1&challenge=abc'],
      ['challenge with bad characters', `relay=1&challenge=${'+'.repeat(43)}`],
    ])('%s', async (_label, query) => {
      const reply = await start('google', ALPHA, query);
      expect(reply.state).toBeNull();
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
    });

    it.each([
      ['protocol-relative', '//evil.example'],
      ['backslash', '/\\evil.example'],
      ['absolute URL', 'https://evil.example/'],
      ['no leading slash', 'evil.example'],
      ['control character', '/register\r\nLocation: https://evil.example'],
    ])('prefill redirect: %s', async (_label, redirect) => {
      const reply = await start(
        'google',
        ALPHA,
        `relay=1&challenge=${CHALLENGE}&mode=prefill&redirect=${encodeURIComponent(redirect)}`,
      );
      expect(reply.state).toBeNull();
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
    });

    it('a disabled or not-ACTIVE host (not in the resolver) is refused', async () => {
      hostTable.delete(ALPHA);
      const reply = await start('google');
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
    });
  });

  describe('callback: bad states never reach the provider code exchange', () => {
    async function expectRefused(state: string) {
      const reply = await googleCallback(state);
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
      expect(providerExchanges).toEqual([]);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
      expect(oauthService.handleOAuthLogin).not.toHaveBeenCalled();
    }

    function decode(state: string) {
      const body = state.slice(0, state.lastIndexOf('.'));
      return JSON.parse(
        Buffer.from(body.slice(RELAY_STATE_PREFIX.length), 'base64url').toString('utf8'),
      );
    }

    function forge(payload: object, secret = JWT_SECRET) {
      const key = createHmac('sha256', secret).update('opencoop:oauth-relay-state:v1').digest();
      const body = `${RELAY_STATE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
      return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
    }

    it('replayed state', async () => {
      const { state } = await start('google');
      ticketFrom((await googleCallback(state as string)).location);
      providerExchanges.length = 0;
      jest.clearAllMocks();
      await expectRefused(state as string);
    });

    it('expired state', async () => {
      const { state } = await start('google');
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now + 601_000);
      await expectRefused(state as string);
    });

    it('tampered payload (host swapped, old signature kept)', async () => {
      const { state } = await start('google');
      const sig = (state as string).slice((state as string).lastIndexOf('.') + 1);
      const payload = { ...decode(state as string), h: 'evil.example' };
      const body = `${RELAY_STATE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
      await expectRefused(`${body}.${sig}`);
    });

    it('tampered signature', async () => {
      const { state } = await start('google');
      const s = state as string;
      const last = s.at(-1) === 'A' ? 'B' : 'A';
      await expectRefused(`${s.slice(0, -1)}${last}`);
    });

    it('signed with another secret (other environment)', async () => {
      const { state } = await start('google');
      await expectRefused(
        forge(decode(state as string), 'another-secret-0123456789abcdef01234567'),
      );
    });

    it('minted on acc, presented to prod (same secret)', async () => {
      process.env.FRONTEND_URL = 'https://acc.opencoop.be';
      const { state } = await start('google');
      process.env.FRONTEND_URL = `https://${PLATFORM}`;
      await expectRefused(state as string);
    });

    it('Google state on the Apple callback', async () => {
      const { state } = await start('google');
      const reply = await send('POST', '/auth/apple/callback', PLATFORM, { code: 'good', state });
      expect(reply.location).toBe(`https://${PLATFORM}/login?error=oauth`);
      expect(providerExchanges).toEqual([]);
    });

    it('validly signed state naming a host the coop does not own (forged by a key holder)', async () => {
      const { state } = await start('google');
      await expectRefused(forge({ ...decode(state as string), h: BETA }));
    });

    it('validly signed state with a platform return host', async () => {
      const { state } = await start('google');
      await expectRefused(forge({ ...decode(state as string), h: PLATFORM }));
    });

    it('expiry pushed far into the future', async () => {
      const { state } = await start('google');
      await expectRefused(
        forge({ ...decode(state as string), x: Math.floor(Date.now() / 1000) + 86400 }),
      );
    });

    it('host moved to another coop between start and callback', async () => {
      const { state } = await start('google');
      hostTable.set(ALPHA, 'beta');
      await expectRefused(state as string);
    });

    it('host deactivated between start and callback', async () => {
      const { state } = await start('google');
      hostTable.delete(ALPHA);
      await expectRefused(state as string);
    });

    it('garbage state with the relay prefix', async () => {
      await expectRefused(`${RELAY_STATE_PREFIX}not-base64!.x`);
    });
  });

  describe('callback failures after a valid state', () => {
    it('a failed provider code exchange goes back to the coop host login page', async () => {
      const { state } = await start('google');
      const reply = await googleCallback(state as string, 'bad');
      expect(reply.location).toBe(`https://${ALPHA}/login?error=oauth`);
    });
  });

  describe('exchange: one-time code', () => {
    it('cannot be used twice', async () => {
      const code = await relayCode();
      expect((await exchange(code)).status).toBe(200);
      const again = await exchange(code);
      expect(again.status).toBe(400);
      expect(oauthService.issueRelaySession).toHaveBeenCalledTimes(1);
    });

    it('expires after 60 seconds', async () => {
      const code = await relayCode();
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now + 61_000);
      expect((await exchange(code)).status).toBe(400);
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();
    });

    it('minted for host A cannot be redeemed on host B (other coop)', async () => {
      const code = await relayCode();
      expect((await exchange(code, BETA)).status).toBe(400);
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();
    });

    it('minted for the custom host cannot be redeemed on the same coop alias', async () => {
      const code = await relayCode();
      expect((await exchange(code, ALPHA_ALIAS)).status).toBe(400);
    });

    it('cannot be redeemed on the platform host', async () => {
      const code = await relayCode();
      expect((await exchange(code, PLATFORM)).status).toBe(400);
    });

    it('refused when the host now belongs to another coop', async () => {
      const code = await relayCode();
      hostTable.set(ALPHA, 'beta');
      expect((await exchange(code)).status).toBe(400);
    });

    it('a wrong verifier burns the code', async () => {
      const code = await relayCode();
      expect((await exchange(code, ALPHA, 'w'.repeat(43))).status).toBe(400);
      expect((await exchange(code)).status).toBe(400);
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();
    });

    it('a failed host check burns the code too', async () => {
      const code = await relayCode();
      expect((await exchange(code, BETA)).status).toBe(400);
      expect((await exchange(code)).status).toBe(400);
    });

    it.each([
      ['missing verifier', { code: 'x'.repeat(43) }],
      ['non-string code', { code: 42, verifier: VERIFIER }],
      ['unknown code', { code: 'x'.repeat(43), verifier: VERIFIER }],
    ])('%s is a 400', async (_label, body) => {
      const reply = await send('POST', '/auth/oauth/relay/exchange', ALPHA, body);
      expect(reply.status).toBe(400);
    });

    it('every refusal has the same message', async () => {
      const code = await relayCode();
      const wrongHost = await exchange(code, BETA);
      const unknown = await exchange('y'.repeat(43));
      expect(wrongHost.body.message).toBe('Invalid or expired login code');
      expect(unknown.body.message).toBe(wrongHost.body.message);
    });
  });

  describe('confirmation step on the platform host (custom-domain owner attack)', () => {
    /** A custom-domain owner starts a login on their own host and sends the provider URL to a victim. */
    async function victimConsents(): Promise<string> {
      const { state } = await start('google', BETA);
      const back = await googleCallback(state as string);
      return ticketFrom(back.location);
    }

    it('consent alone changes nothing: no account work, no code, no session, nothing sent to the coop host', async () => {
      const { state } = await start('google', BETA);
      const back = await googleCallback(state as string);
      expect(back.location?.startsWith(`https://${PLATFORM}/oauth-confirm?ticket=`)).toBe(true);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
      expect(oauthService.issueRelaySession).not.toHaveBeenCalled();
      expect([...redis.store.keys()].some((key) => key.startsWith('oauth-relay:code:'))).toBe(
        false,
      );
    });

    it('the confirmation page names the coop host the login goes to', async () => {
      const ticket = await victimConsents();
      const reply = await ticketCall('ticket', ticket);
      expect(reply.body).toEqual({ host: BETA, email: 'j@x.com' });
    });

    it('cancel burns the ticket: a later confirm fails and nobody is logged in', async () => {
      const ticket = await victimConsents();
      expect((await ticketCall('cancel', ticket)).status).toBe(204);
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
      expect((await ticketCall('ticket', ticket)).status).toBe(400);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it('a ticket confirms once', async () => {
      const ticket = await victimConsents();
      expect((await ticketCall('confirm', ticket)).status).toBe(200);
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
      expect(oauthService.resolveOAuthUser).toHaveBeenCalledTimes(1);
    });

    it('a ticket expires after 5 minutes', async () => {
      const ticket = await victimConsents();
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now + 301_000);
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it.each([
      ['the coop host', BETA],
      ['another coop host', ALPHA],
      ['a platform subdomain', `api.${PLATFORM}`],
    ])('ticket endpoints refuse %s (platform host only)', async (_label, host) => {
      const ticket = await victimConsents();
      for (const action of ['ticket', 'confirm', 'cancel'] as const) {
        expect((await ticketCall(action, ticket, host)).status).toBe(400);
      }
      // Refused before use: the ticket still works on the platform host.
      expect((await ticketCall('confirm', ticket)).status).toBe(200);
    });

    it.each(['application/x-www-form-urlencoded', 'text/plain'])(
      'confirm refuses a %s body (cross-site form)',
      async (contentType) => {
        const ticket = await victimConsents();
        const reply = await send(
          'POST',
          '/auth/oauth/relay/confirm',
          PLATFORM,
          `ticket=${encodeURIComponent(ticket)}`,
          { 'content-type': contentType },
        );
        expect(reply.status).toBe(400);
        expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
      },
    );

    it('confirm fails when the host left the coop after consent', async () => {
      const ticket = await victimConsents();
      hostTable.delete(BETA);
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it.each([
      ['unknown', 'z'.repeat(43)],
      ['malformed', 'not a ticket'],
      ['non-string', 42],
    ])('%s ticket is a 400', async (_label, ticket) => {
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
    });

    it('a provider without an email: no ticket, no account work, the platform page explains', async () => {
      const { state } = await start('google', BETA);
      const back = await googleCallback(state as string, 'noemail');
      expect(back.location).toBe(`https://${PLATFORM}/oauth-confirm?error=missing_email`);
      expect([...redis.store.keys()].some((key) => key.startsWith('oauth-relay:ticket:'))).toBe(
        false,
      );
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it('a stored ticket without an email is a clean 400, never a login', async () => {
      const { createHash: hash } = jest.requireActual('crypto');
      const ticket = 'e'.repeat(43);
      const key = `oauth-relay:ticket:${hash('sha256').update(ticket).digest('base64url')}`;
      await redis.setChallenge(
        key,
        JSON.stringify({ v: 1, p: 'google', h: BETA, c: 'coop-beta', k: CHALLENGE, pid: 'g1' }),
        300,
      );
      expect((await ticketCall('ticket', ticket)).status).toBe(400);
      expect((await ticketCall('confirm', ticket)).status).toBe(400);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
    });

    it('refusals are logged at info with the reason only', async () => {
      const { state } = await start('google');
      await googleCallback(state as string); // uses the state
      logged.length = 0;
      await googleCallback(state as string); // replay
      expect(logged).toContain('OAuth relay refused on GET /auth/google/callback: replayed');
      expect(logged.join('\n')).not.toContain(state as string);
    });

    it('Redis holds the ticket only as a hash', async () => {
      const ticket = await victimConsents();
      expect(JSON.stringify([...redis.store.entries()])).not.toContain(ticket);
    });

    it('with the flag off the ticket endpoints answer 404', async () => {
      delete process.env.CUSTOM_DOMAINS_ENABLED;
      for (const action of ['ticket', 'confirm', 'cancel'] as const) {
        expect((await ticketCall(action, 'z'.repeat(43))).status).toBe(404);
      }
    });
  });

  describe('host-scoped session (CD-6)', () => {
    it('a SYSTEM_ADMIN is refused at confirm, before any account work, with PLATFORM_ROLE_ON_TENANT_HOST', async () => {
      oauthService.findOAuthUserRole.mockResolvedValueOnce({ role: 'SYSTEM_ADMIN' });
      const { state } = await start('google');
      const ticket = ticketFrom((await googleCallback(state as string)).location);
      const reply = await ticketCall('confirm', ticket);
      expect(reply.status).toBe(403);
      expect(reply.body.code).toBe(PLATFORM_ROLE_ON_TENANT_HOST);
      expect(oauthService.resolveOAuthUser).not.toHaveBeenCalled();
      expect([...redis.store.keys()].some((key) => key.startsWith('oauth-relay:code:'))).toBe(
        false,
      );
    });

    it('a new account (no user yet) may continue; the session is scoped anyway', async () => {
      oauthService.findOAuthUserRole.mockResolvedValueOnce(null);
      const code = await relayCode();
      expect((await exchange(code)).status).toBe(200);
      expect(oauthService.issueRelaySession).toHaveBeenCalledWith(expect.anything(), {
        coopId: 'coop-alpha',
        host: ALPHA,
      });
    });

    it('a refusal at exchange (platform role) is passed on, not turned into a session', async () => {
      const { ForbiddenException } = jest.requireActual('@nestjs/common');
      oauthService.issueRelaySession.mockRejectedValueOnce(
        new ForbiddenException({ statusCode: 403, code: PLATFORM_ROLE_ON_TENANT_HOST }),
      );
      const code = await relayCode();
      const reply = await exchange(code);
      expect(reply.status).toBe(403);
      expect(reply.body.code).toBe(PLATFORM_ROLE_ON_TENANT_HOST);
    });

    it('a relay token fits only its own coop host (real scope check)', async () => {
      const scopes = app.get(HostSessionScopeService);
      const token = { coopId: 'coop-alpha', host: ALPHA };
      await expect(
        scopes.assertTokenFitsRequest(token, {
          headers: { host: ALPHA },
          method: 'GET',
          path: '/auth/me',
        }),
      ).resolves.toBeUndefined();
      for (const req of [
        { headers: { host: PLATFORM }, method: 'GET', path: '/auth/me' },
        { headers: { host: BETA }, method: 'GET', path: '/auth/me' },
        { headers: { host: ALPHA }, method: 'GET', path: '/system/coops' },
        {
          headers: { host: ALPHA },
          method: 'GET',
          path: '/admin/coops/x',
          params: { coopId: 'coop-beta' },
        },
      ]) {
        await expect(scopes.assertTokenFitsRequest(token, req)).rejects.toBeDefined();
      }
    });

    it('with the flag off a scoped token is refused everywhere', async () => {
      delete process.env.CUSTOM_DOMAINS_ENABLED;
      const scopes = app.get(HostSessionScopeService);
      await expect(
        scopes.assertTokenFitsRequest(
          { coopId: 'coop-alpha', host: ALPHA },
          { headers: { host: ALPHA }, method: 'GET', path: '/auth/me' },
        ),
      ).rejects.toBeDefined();
    });
  });

  describe('no secrets in logs or URLs', () => {
    it('logs carry neither the state, the code, the verifier nor a token', async () => {
      const { state } = await start('google');
      await googleCallback(state as string, 'bad'); // logs a failure
      const { state: second } = await start('google');
      const back = await googleCallback(second as string);
      const ticket = ticketFrom(back.location);
      await ticketCall('ticket', ticket);
      const code = relayCodeFrom(await confirmFrom(back));
      await exchange(code, BETA);
      await exchange(code);

      const all = logged.join('\n');
      expect(logged.length).toBeGreaterThan(0);
      for (const secret of [
        state,
        second,
        ticket,
        code,
        VERIFIER,
        ACCESS_TOKEN,
        REFRESH_TOKEN,
        'code=',
      ]) {
        expect(all).not.toContain(secret as string);
      }
    });

    it('Redis holds the code only as a hash and no token', async () => {
      const code = await relayCode();
      const dump = JSON.stringify([...redis.store.entries()]);
      expect(dump).not.toContain(code);
      expect(dump).not.toContain(ACCESS_TOKEN);
      expect(dump).not.toContain(REFRESH_TOKEN);
    });
  });
});
