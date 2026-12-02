import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'http';
import { HostResolverSecretGuard } from './host-resolver-secret.guard';
import { HostResolverService } from './host-resolver.service';
import { HostsController } from './hosts.controller';

const SECRET = 'test-resolver-secret-0123456789abcdef';
const ENV_KEYS = ['CUSTOM_DOMAINS_ENABLED', 'HOST_RESOLVER_SECRET'] as const;

interface Reply {
  status: number;
  body: unknown;
}

describe('HostsController GET /hosts/resolve', () => {
  let app: INestApplication;
  let port: number;
  const saved: Record<string, string | undefined> = {};
  const resolver = { resolve: jest.fn() };

  /** Raw HTTP so the test controls the Host header too. */
  function get(path: string, headers: Record<string, string> = {}): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: raw ? JSON.parse(raw) : null }),
        );
      });
      req.on('error', reject);
      req.end();
    });
  }

  const withSecret = (extra: Record<string, string> = {}) => ({
    'x-opencoop-resolver-secret': SECRET,
    ...extra,
  });

  beforeAll(async () => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    const moduleRef = await Test.createTestingModule({
      controllers: [HostsController],
      providers: [HostResolverSecretGuard, { provide: HostResolverService, useValue: resolver }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    resolver.resolve.mockReset();
    resolver.resolve.mockResolvedValue({ coopSlug: 'alpha', kind: 'custom' });
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    process.env.HOST_RESOLVER_SECRET = SECRET;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('returns the resolution with the right secret', async () => {
    const reply = await get('/hosts/resolve?host=leden.alpha.be', withSecret());
    expect(reply).toEqual({ status: 200, body: { coopSlug: 'alpha', kind: 'custom' } });
    expect(resolver.resolve).toHaveBeenCalledWith('leden.alpha.be');
  });

  it.each([undefined, 'false', '1', 'TRUE', 'yes'])(
    'returns 404 without calling the resolver when the flag is %p',
    async (flag) => {
      if (flag === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
      else process.env.CUSTOM_DOMAINS_ENABLED = flag;
      const reply = await get('/hosts/resolve?host=leden.alpha.be', withSecret());
      expect(reply.status).toBe(404);
      expect(resolver.resolve).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, '', 'short-secret', SECRET.slice(0, 31)])(
    'returns 404 when HOST_RESOLVER_SECRET is %p',
    async (secret) => {
      if (secret === undefined) delete process.env.HOST_RESOLVER_SECRET;
      else process.env.HOST_RESOLVER_SECRET = secret;
      const headers = { 'x-opencoop-resolver-secret': secret ?? '' };
      const reply = await get('/hosts/resolve?host=leden.alpha.be', headers);
      expect(reply.status).toBe(404);
      expect(resolver.resolve).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['missing', {}],
    ['empty', { 'x-opencoop-resolver-secret': '' }],
    ['wrong', { 'x-opencoop-resolver-secret': 'test-resolver-secret-0123456789abcdeX' }],
    ['a prefix', { 'x-opencoop-resolver-secret': SECRET.slice(0, 32) }],
    ['longer', { 'x-opencoop-resolver-secret': `${SECRET}0` }],
    ['in another header', { authorization: `Bearer ${SECRET}` }],
  ])('returns 404 when the secret header is %s', async (_label, headers) => {
    const reply = await get('/hosts/resolve?host=leden.alpha.be', headers);
    expect(reply.status).toBe(404);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('returns a JSON 404 when the resolver finds nothing', async () => {
    resolver.resolve.mockResolvedValue(null);
    const reply = await get('/hosts/resolve?host=unknown.example.be', withSecret());
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ statusCode: 404 });
  });

  it.each([
    '/hosts/resolve',
    '/hosts/resolve?host=',
    '/hosts/resolve?host=a.be&host=b.be',
    '/hosts/resolve?host[x]=a.be',
  ])('returns 404 for %s without calling the resolver', async (path) => {
    const reply = await get(path, withSecret());
    expect(reply.status).toBe(404);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('ignores Host and X-Forwarded-Host', async () => {
    const reply = await get(
      '/hosts/resolve?host=leden.alpha.be',
      withSecret({
        host: 'leden.bravo.be',
        'x-forwarded-host': 'other.example.be',
        'x-forwarded-for': '203.0.113.9',
      }),
    );
    expect(reply.status).toBe(200);
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
    expect(resolver.resolve).toHaveBeenCalledWith('leden.alpha.be');
  });

  it('passes the query value through unchanged (the service normalises it)', async () => {
    await get('/hosts/resolve?host=LEDEN.Alpha.be%3A443', withSecret());
    expect(resolver.resolve).toHaveBeenCalledWith('LEDEN.Alpha.be:443');
  });

  it('does not echo extra fields from the resolver', async () => {
    resolver.resolve.mockResolvedValue({ coopSlug: 'alpha', kind: 'alias', coopId: 'secret' });
    const reply = await get('/hosts/resolve?host=alpha.opencoop.be', withSecret());
    expect(reply.body).toEqual({ coopSlug: 'alpha', kind: 'alias' });
  });
});
