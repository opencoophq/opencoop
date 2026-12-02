import 'reflect-metadata';
import { Controller, Get, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IncomingHttpHeaders, request as httpRequest } from 'http';
import { AppUrlService } from '../../common/urls/app-url.service';
import { HostResolverService } from './host-resolver.service';
import type { HostResolution } from './host-resolver.types';
import { CORS_EXPOSED_HEADERS, RequestHostService } from './request-host.service';

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;

const RESOLUTIONS: Record<string, HostResolution> = {
  'leden.example.be': { coopSlug: 'coop-a', kind: 'custom' },
  'coop-a.opencoop.be': { coopSlug: 'coop-a', kind: 'alias' },
  'acc-coop-a.opencoop.eu': { coopSlug: 'coop-a', kind: 'alias' },
};

function fakeResolve(host: unknown): Promise<HostResolution | null> {
  return Promise.resolve(typeof host === 'string' ? (RESOLUTIONS[host] ?? null) : null);
}

describe('RequestHostService', () => {
  const saved: Record<string, string | undefined> = {};
  const resolver = { resolve: jest.fn() };
  let service: RequestHostService;

  function setEnv(frontendUrl: string | undefined, flag: string | undefined): void {
    if (frontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = frontendUrl;
    if (flag === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
    else process.env.CUSTOM_DOMAINS_ENABLED = flag;
  }

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    resolver.resolve.mockReset();
    resolver.resolve.mockImplementation(fakeResolve);
    service = new RequestHostService(
      new AppUrlService(),
      resolver as unknown as HostResolverService,
    );
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  const PLATFORM_RP = { scope: 'platform', rpId: 'opencoop.be', origin: 'https://opencoop.be' };

  describe('relyingParty', () => {
    describe('flag off', () => {
      it.each([undefined, '', 'false', 'TRUE', '1', 'yes', ' true', 'true '])(
        'CUSTOM_DOMAINS_ENABLED=%p returns the platform RP for a custom host',
        async (flag) => {
          setEnv('https://opencoop.be', flag);
          await expect(service.relyingParty('leden.example.be')).resolves.toEqual(PLATFORM_RP);
          await expect(service.relyingParty('coop-a.opencoop.be')).resolves.toEqual(PLATFORM_RP);
          expect(resolver.resolve).not.toHaveBeenCalled();
        },
      );
    });

    describe('flag on', () => {
      beforeEach(() => setEnv('https://opencoop.be', 'true'));

      it.each([
        'opencoop.be',
        'acc.opencoop.be',
        'opencoop.eu',
        'api.opencoop.be',
        'www.opencoop.be',
        'OPENCOOP.BE:443',
      ])('platform host %p gets the platform RP without calling the resolver', async (host) => {
        await expect(service.relyingParty(host)).resolves.toEqual(PLATFORM_RP);
        expect(resolver.resolve).not.toHaveBeenCalled();
      });

      it.each([undefined, null, '', '   ', 42, {}, ['leden.example.be']])(
        'missing or non-string host %p gets the platform RP',
        async (host) => {
          await expect(service.relyingParty(host)).resolves.toEqual(PLATFORM_RP);
          expect(resolver.resolve).not.toHaveBeenCalled();
        },
      );

      it.each(['a@b.be', 'leden.example.be:abc', '1.2.3.4', '[::1]', 'leden_x.example.be'])(
        'invalid host %p gets the platform RP without calling the resolver',
        async (host) => {
          await expect(service.relyingParty(host)).resolves.toEqual(PLATFORM_RP);
          expect(resolver.resolve).not.toHaveBeenCalled();
        },
      );

      it('localhost:3001 (not mapped) gets the platform RP', async () => {
        await expect(service.relyingParty('localhost:3001')).resolves.toEqual(PLATFORM_RP);
      });

      it('an ACTIVE custom domain gets a tenant RP for that exact host', async () => {
        await expect(service.relyingParty('leden.example.be')).resolves.toEqual({
          scope: 'tenant',
          rpId: 'leden.example.be',
          origin: 'https://leden.example.be',
          coopSlug: 'coop-a',
          kind: 'custom',
        });
        expect(resolver.resolve).toHaveBeenCalledWith('leden.example.be');
      });

      it.each([
        'leden.example.be:443',
        'LEDEN.Example.BE',
        'leden.example.be.',
        ' leden.example.be:8443 ',
      ])('normalises %p before resolving', async (host) => {
        const rp = await service.relyingParty(host);
        expect(rp).toEqual({
          scope: 'tenant',
          rpId: 'leden.example.be',
          origin: 'https://leden.example.be',
          coopSlug: 'coop-a',
          kind: 'custom',
        });
        expect(resolver.resolve).toHaveBeenCalledWith('leden.example.be');
      });

      it.each(['coop-a.opencoop.be', 'acc-coop-a.opencoop.eu'])(
        'alias %p gets a tenant RP of kind alias',
        async (host) => {
          await expect(service.relyingParty(host)).resolves.toEqual({
            scope: 'tenant',
            rpId: host,
            origin: `https://${host}`,
            coopSlug: 'coop-a',
            kind: 'alias',
          });
        },
      );

      it.each(['removed.example.be', 'unknown.opencoop.be', 'acc-coop-b.opencoop.be'])(
        'unresolved host %p gets the platform RP',
        async (host) => {
          await expect(service.relyingParty(host)).resolves.toEqual(PLATFORM_RP);
          expect(resolver.resolve).toHaveBeenCalledWith(host);
        },
      );

      it('never returns a parent domain as the tenant RP ID', async () => {
        for (const host of ['leden.example.be', 'coop-a.opencoop.be', 'acc-coop-a.opencoop.eu']) {
          const rp = await service.relyingParty(host);
          expect(rp.scope).toBe('tenant');
          expect(rp.rpId).toBe(host);
          expect(['example.be', 'opencoop.be', 'opencoop.eu']).not.toContain(rp.rpId);
          expect(rp.origin).toBe(`https://${host}`);
        }
      });

      it('a host that resolved earlier and is removed now gets the platform RP', async () => {
        await expect(service.relyingParty('leden.example.be')).resolves.toMatchObject({
          scope: 'tenant',
        });
        resolver.resolve.mockResolvedValue(null);
        await expect(service.relyingParty('leden.example.be')).resolves.toEqual(PLATFORM_RP);
      });

      it('derives the platform RP from a localhost FRONTEND_URL', async () => {
        setEnv('http://localhost:3002', 'true');
        await expect(service.relyingParty('opencoop.be')).resolves.toEqual({
          scope: 'platform',
          rpId: 'localhost',
          origin: 'http://localhost:3002',
        });
        await expect(service.relyingParty(undefined)).resolves.toEqual({
          scope: 'platform',
          rpId: 'localhost',
          origin: 'http://localhost:3002',
        });
      });
    });
  });

  describe('isAllowedOrigin', () => {
    describe('flag on, FRONTEND_URL https://opencoop.be', () => {
      beforeEach(() => setEnv('https://opencoop.be', 'true'));

      it.each([
        'https://opencoop.be',
        'https://opencoop.eu',
        'https://leden.example.be',
        'https://coop-a.opencoop.be',
        'https://acc-coop-a.opencoop.eu',
      ])('allows %p', async (origin) => {
        await expect(service.isAllowedOrigin(origin)).resolves.toBe(true);
      });

      it.each([
        'http://leden.example.be',
        'https://leden.example.be:443',
        'https://leden.example.be:8443',
        'https://leden.example.be/',
        'https://leden.example.be/path',
        'https://user@leden.example.be',
        'https://LEDEN.example.be',
        'https://leden.example.be.',
        'null',
        '',
        '*',
        'https://evil.com',
        'https://leden.example.be.evil.com',
        'https://evil.com?x=https://leden.example.be',
        'https://api.opencoop.be',
        'https://docs.opencoop.be',
        'https://acc.opencoop.be',
        'https://unknown.opencoop.be',
        'https://removed.example.be',
        'http://opencoop.be',
        'https://opencoop.be/',
        'https://opencoop.be:443',
        'https://evil-opencoop.be',
        'https://opencoop.be.evil.com',
      ])('denies %p', async (origin) => {
        await expect(service.isAllowedOrigin(origin)).resolves.toBe(false);
      });

      it.each([undefined, null, 42, {}, ['https://opencoop.be']])(
        'denies non-string %p',
        async (origin) => {
          await expect(service.isAllowedOrigin(origin)).resolves.toBe(false);
        },
      );

      it('never asks the resolver about platform-zone platform hosts', async () => {
        await service.isAllowedOrigin('https://api.opencoop.be');
        await service.isAllowedOrigin('https://docs.opencoop.be');
        expect(resolver.resolve).not.toHaveBeenCalled();
      });

      it('fails closed when the resolver throws', async () => {
        resolver.resolve.mockRejectedValue(new Error('redis down'));
        await expect(service.isAllowedOrigin('https://leden.example.be')).resolves.toBe(false);
      });

      it('denies a host that resolved earlier and is removed now', async () => {
        await expect(service.isAllowedOrigin('https://leden.example.be')).resolves.toBe(true);
        resolver.resolve.mockResolvedValue(null);
        await expect(service.isAllowedOrigin('https://leden.example.be')).resolves.toBe(false);
      });
    });

    it('allows both zones of acc when FRONTEND_URL is https://acc.opencoop.be', async () => {
      setEnv('https://acc.opencoop.be', 'true');
      await expect(service.isAllowedOrigin('https://acc.opencoop.be')).resolves.toBe(true);
      await expect(service.isAllowedOrigin('https://acc.opencoop.eu')).resolves.toBe(true);
      await expect(service.isAllowedOrigin('https://opencoop.be')).resolves.toBe(false);
    });

    it('flag off: denies tenant origins without calling the resolver', async () => {
      setEnv('https://opencoop.be', undefined);
      for (const origin of [
        'https://leden.example.be',
        'https://coop-a.opencoop.be',
        'https://acc-coop-a.opencoop.eu',
      ]) {
        await expect(service.isAllowedOrigin(origin)).resolves.toBe(false);
      }
      expect(resolver.resolve).not.toHaveBeenCalled();
    });
  });

  describe('corsOptions', () => {
    it('flag off: exactly the options main.ts passed before CD-6', () => {
      setEnv('https://opencoop.be', undefined);
      expect(service.corsOptions()).toStrictEqual({
        credentials: true,
        exposedHeaders: [
          'X-Session-Token',
          'Content-Disposition',
          'X-Register-Extract-Hash',
          'X-Register-Extract-Id',
        ],
        origin: 'https://opencoop.be',
      });
    });

    it('flag off: origin is FRONTEND_URL as configured (a string)', () => {
      setEnv('https://acc.opencoop.be/', 'TRUE');
      expect(service.corsOptions().origin).toBe('https://acc.opencoop.be/');
      setEnv(undefined, 'false');
      expect(service.corsOptions().origin).toBe('http://localhost:3002');
    });

    it('does not share the exposed-headers array with the constant', () => {
      setEnv('https://opencoop.be', undefined);
      const options = service.corsOptions();
      expect(options.exposedHeaders).toEqual(CORS_EXPOSED_HEADERS);
      expect(options.exposedHeaders).not.toBe(CORS_EXPOSED_HEADERS);
    });

    it('flag on: origin is a per-request function', () => {
      setEnv('https://opencoop.be', 'true');
      const options = service.corsOptions();
      expect(typeof options.origin).toBe('function');
      expect(options.credentials).toBe(true);
      expect(options.exposedHeaders).toEqual(CORS_EXPOSED_HEADERS);
    });
  });
});

@Controller('ping')
class PingController {
  @Get()
  get() {
    return { ok: true };
  }

  @Post()
  post() {
    return { ok: true };
  }
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
}

describe('RequestHostService CORS through the real cors middleware', () => {
  const saved: Record<string, string | undefined> = {};
  const resolver = { resolve: jest.fn() };
  let app: INestApplication | undefined;
  let port: number;

  async function startApp(frontendUrl: string, flag: string | undefined): Promise<void> {
    process.env.FRONTEND_URL = frontendUrl;
    if (flag === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
    else process.env.CUSTOM_DOMAINS_ENABLED = flag;
    const moduleRef = await Test.createTestingModule({
      controllers: [PingController],
      providers: [
        RequestHostService,
        AppUrlService,
        { provide: HostResolverService, useValue: resolver },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableCors(app.get(RequestHostService).corsOptions());
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  }

  /** Raw node:http so Origin and Host are sent exactly as given. */
  function send(method: string, headers: Record<string, string> = {}): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path: '/ping', method, headers },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  const preflight = (origin: string, extra: Record<string, string> = {}) =>
    send('OPTIONS', {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type',
      ...extra,
    });

  const corsHeaderNames = (headers: IncomingHttpHeaders) =>
    Object.keys(headers).filter((name) => name.startsWith('access-control-'));

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    resolver.resolve.mockReset();
    resolver.resolve.mockImplementation(fakeResolve);
  });

  afterEach(async () => {
    if (app) await app.close();
    app = undefined;
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  describe('flag on', () => {
    beforeEach(() => startApp('https://opencoop.be', 'true'));

    it.each(['https://leden.example.be', 'https://coop-a.opencoop.be', 'https://opencoop.eu'])(
      'GET from allowed origin %p echoes it with credentials',
      async (origin) => {
        const res = await send('GET', { origin });
        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe(origin);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(String(res.headers.vary)).toMatch(/\bOrigin\b/);
        expect(res.headers['access-control-expose-headers']).toContain('X-Session-Token');
      },
    );

    it('preflight from an allowed origin returns 204 with CORS headers', async () => {
      const res = await preflight('https://leden.example.be');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe('https://leden.example.be');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-methods']).toContain('POST');
      expect(String(res.headers.vary)).toMatch(/\bOrigin\b/);
    });

    it.each(['https://evil.com', 'https://leden.example.be.evil.com', 'null'])(
      'GET and preflight from denied origin %p get no CORS headers',
      async (origin) => {
        const get = await send('GET', { origin });
        expect(corsHeaderNames(get.headers)).toEqual([]);
        const pre = await preflight(origin);
        expect(corsHeaderNames(pre.headers)).toEqual([]);
      },
    );

    it('a spoofed Host header does not allow a foreign origin', async () => {
      const get = await send('GET', { host: 'leden.example.be', origin: 'https://evil.com' });
      expect(corsHeaderNames(get.headers)).toEqual([]);
      const pre = await preflight('https://evil.com', { host: 'leden.example.be' });
      expect(corsHeaderNames(pre.headers)).toEqual([]);
    });

    it('a request without Origin gets no Access-Control-Allow-Origin', async () => {
      const res = await send('GET');
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('a resolver error denies the origin', async () => {
      resolver.resolve.mockRejectedValue(new Error('redis down'));
      const res = await send('GET', { origin: 'https://leden.example.be' });
      expect(corsHeaderNames(res.headers)).toEqual([]);
    });
  });

  describe('flag off (pre-CD-6 behaviour)', () => {
    beforeEach(() => startApp('https://opencoop.be', undefined));

    it.each(['https://opencoop.be', 'https://leden.example.be', 'https://evil.com'])(
      'origin %p gets the configured string as Access-Control-Allow-Origin',
      async (origin) => {
        const res = await send('GET', { origin });
        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe('https://opencoop.be');
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(res.headers['access-control-expose-headers']).toContain('X-Session-Token');
      },
    );

    it('preflight echoes the configured string', async () => {
      const res = await preflight('https://leden.example.be');
      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe('https://opencoop.be');
      expect(res.headers['access-control-allow-credentials']).toBe('true');
    });

    it('never calls the resolver', async () => {
      await send('GET', { origin: 'https://leden.example.be' });
      await preflight('https://leden.example.be');
      expect(resolver.resolve).not.toHaveBeenCalled();
    });
  });
});
