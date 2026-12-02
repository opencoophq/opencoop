/** @jest-environment node */
import { NextRequest } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import middleware, { config } from './middleware';

const SECRET = 'test-resolver-secret-0123456789abcdef';
const API = 'http://api.internal:3001';
const ENV_KEYS = ['CUSTOM_DOMAINS_ENABLED', 'API_URL', 'HOST_RESOLVER_SECRET', 'FRONTEND_URL'];

const intl = createMiddleware(routing);
const originalFetch = global.fetch;
const savedEnv: Record<string, string | undefined> = {};
let fetchMock: jest.Mock;

function req(host: string, path: string, headers: Record<string, string> = {}): NextRequest {
  // The URL host is a placeholder: the middleware reads only the Host header.
  const urlHost = /^[\x21-\x7e]+$/.test(host) && !/[@_\s]/.test(host) ? host : 'placeholder.test';
  return new NextRequest(`https://${urlHost}${path}`, { headers: { host, ...headers } });
}

function snapshot(res: Response) {
  return {
    status: res.status,
    location: res.headers.get('location'),
    rewrite: res.headers.get('x-middleware-rewrite'),
    next: res.headers.get('x-middleware-next'),
  };
}

function resolverReturns(status: number, body: unknown = {}) {
  fetchMock.mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

function enable() {
  process.env.CUSTOM_DOMAINS_ENABLED = 'true';
  process.env.API_URL = API;
  process.env.HOST_RESOLVER_SECRET = SECRET;
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  fetchMock = jest.fn(async () => {
    throw new Error('fetch must be mocked per test');
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  global.fetch = originalFetch;
});

const PATHS = ['/', '/nl', '/nl/bronsgroen/login', '/dashboard', '/nl/dashboard'];

describe('flag off', () => {
  it.each([[undefined], ['false'], ['1']])(
    'CUSTOM_DOMAINS_ENABLED=%p is plain next-intl for every host and path',
    async (flag) => {
      if (flag !== undefined) process.env.CUSTOM_DOMAINS_ENABLED = flag;
      process.env.API_URL = API;
      process.env.HOST_RESOLVER_SECRET = SECRET;
      for (const host of ['opencoop.be', 'leden.bronsgroen.be', 'unknown.opencoop.be']) {
        for (const path of PATHS) {
          const actual = await middleware(req(host, path));
          expect(snapshot(actual)).toEqual(snapshot(intl(req(host, path))));
        }
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('flag on, platform hosts', () => {
  it('is plain next-intl and never calls the resolver', async () => {
    enable();
    process.env.FRONTEND_URL = 'https://staging.example.org';
    const hosts = [
      'opencoop.be',
      'acc.opencoop.be',
      'www.opencoop.eu',
      'localhost:3002',
      'staging.example.org',
      '127.0.0.1:3002',
    ];
    for (const host of hosts) {
      for (const path of PATHS) {
        const actual = await middleware(req(host, path));
        const expected = intl(req(host, path));
        expect(snapshot(actual)).toEqual(snapshot(expected));
        expect(actual.headers.get('link')).toBe(expected.headers.get('link'));
      }
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('flag on, resolved tenant host', () => {
  const HOST = 'leden.bronsgroen.be';

  beforeEach(() => {
    enable();
    resolverReturns(200, { coopSlug: 'bronsgroen', kind: 'custom' });
  });

  it.each([
    ['/nl', '/nl/bronsgroen'],
    ['/nl/', '/nl/bronsgroen'],
    ['/nl/login', '/nl/bronsgroen/login'],
    ['/fr/register?x=1', '/fr/bronsgroen/register?x=1'],
    ['/nl/bronsgroen/register', '/nl/bronsgroen/register'],
    ['/nl/dashboard', '/nl/dashboard'],
    ['/en/reset-password?token=abc', '/en/reset-password?token=abc'],
    ['/nl/oauth-callback?relay=abc', '/nl/oauth-callback?relay=abc'],
    // The confirmation page is platform-only: on a tenant host it is a coop path.
    ['/nl/oauth-confirm?ticket=abc', '/nl/bronsgroen/oauth-confirm?ticket=abc'],
    ['/nl/zomeractie', '/nl/bronsgroen/zomeractie'],
    ['/nl/other-coop/login', '/nl/bronsgroen/other-coop/login'],
  ])('%s rewrites to %s on the same host', async (path, target) => {
    const res = await middleware(req(HOST, path));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-rewrite')).toBe(`https://${HOST}${target}`);
    expect(res.headers.get('link')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-next-intl-locale')).toBe(path.slice(1, 3));
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-next-intl-locale');
  });

  it.each(['/', '/login', '/NL/login', '/bronsgroen'])(
    '%s gets the next-intl locale redirect on the same host, not coop-prefixed',
    async (path) => {
      const res = await middleware(req(HOST, path, { 'accept-language': 'nl' }));
      expect(res.status).toBe(307);
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
      const location = new URL(res.headers.get('location') as string);
      expect(location.host).toBe(HOST);
      expect(location.pathname).not.toContain('/bronsgroen/');
      expect(location.pathname.startsWith('/nl')).toBe(true);
    },
  );

  it.each([
    '/nl/%252e%252e/other-coop/login',
    '/nl/bronsgroen/%252e%252e/other-coop/login',
    '/nl/dashboard/%252e%252e/other-coop/login',
    '/nl/bronsgroen/%252E%252E/other-coop',
    '/nl/%252e%252e',
  ])('refuses %s, which next-intl would decode into another coop path', async (path) => {
    const res = await middleware(req(HOST, path));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.headers.get('location')).toBeNull();
  });

  // Exact outcomes. 404: next-intl decodes or collapses the path into another
  // coop, so the rewrite check refuses it. 307: a locale redirect on the same
  // host; the next request is nested under the resolved coop. Rewrite: stays
  // inside the resolved coop.
  const T = `https://${HOST}`;
  it.each([
    ['/%6e%6c/other-coop/login', 404, null, null],
    ['/%6E%6C/other-coop', 404, null, null],
    ['//nl/other-coop/login', 404, null, null],
    ['//nl/other-coop', 404, null, null],
    ['/%6e%6c/other-coop/x.y/login', 404, null, null],
    ['/%6e%6c/other-coop/x.y', 404, null, null],
    ['/%ff', 404, null, null],
    ['/%4EL/other-coop', 307, `${T}/nl/other-coop`, null],
    ['/x.y/other-coop/login', 307, `${T}/nl/x.y/other-coop/login`, null],
    ['/NL/other-coop/a.b', 307, `${T}/nl/other-coop/a.b`, null],
    ['/nl./other-coop/login', 307, `${T}/nl/nl./other-coop/login`, null],
    ['//evil.example/x', 307, `${T}/nl/evil.example/x`, null],
    ['/nl/other-coop/%2e%2e/%2e%2e/en/other-coop', 200, null, `${T}/en/bronsgroen/other-coop`],
  ])('%s never reaches another coop (%i)', async (path, status, location, rewrite) => {
    const res = await middleware(req(HOST, path as string, { 'accept-language': 'nl' }));
    expect(res.status).toBe(status);
    expect(res.headers.get('location')).toBe(location);
    expect(res.headers.get('x-middleware-rewrite')).toBe(rewrite);
    expect(res.headers.get('x-middleware-next')).toBeNull();
  });

  it.each([
    ['/nl/other-coop/x.y/login', '/nl/bronsgroen/other-coop/x.y/login'],
    ['/nl/bronsgroen/x.y', '/nl/bronsgroen/x.y'],
  ])('dotted %s still goes through the tenant rewrite (%s)', async (path, target) => {
    const res = await middleware(req(HOST, path));
    expect(res.headers.get('x-middleware-rewrite')).toBe(`https://${HOST}${target}`);
  });

  it.each(['/logo.png', '/robots.txt', '/marketing/hero.webp', '/legal/dpa.pdf'])(
    'passes the static file %s on after resolving the host',
    async (path) => {
      const res = await middleware(req(HOST, path));
      expect(res.headers.get('x-middleware-next')).toBe('1');
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('refuses a path next-intl cannot decode instead of passing it through', async () => {
    const res = await middleware(req(HOST, '/nl/%E0%A4%A'));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-middleware-next')).toBeNull();
  });
});

describe('flag on, resolver says not found', () => {
  it.each(['unknown.opencoop.be', 'shop.example.org'])(
    '%s gets a static 404, no redirect, no rewrite',
    async (host) => {
      enable();
      resolverReturns(404);
      for (const path of ['/', '/nl', '/nl/login']) {
        const res = await middleware(req(host, path));
        expect(res.status).toBe(404);
        expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-robots-tag')).toBe('noindex');
        expect(res.headers.get('location')).toBeNull();
        expect(res.headers.get('x-middleware-rewrite')).toBeNull();
        expect(await res.text()).toContain('Not found');
      }
    },
  );
});

describe('paths the old matcher skipped', () => {
  const LEGACY = ['/logo.png', '/robots.txt', '/api/health', '/nl/bronsgroen/x.y/login'];

  it.each([[undefined], ['true']])(
    'pass on untouched on platform hosts (flag %p)',
    async (flag) => {
      if (flag) enable();
      for (const host of ['opencoop.be', 'acc.opencoop.be', 'localhost:3002']) {
        for (const path of LEGACY) {
          const res = await middleware(req(host, path));
          expect(snapshot(res)).toEqual({ status: 200, location: null, rewrite: null, next: '1' });
        }
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('pass on untouched for any host with the flag off', async () => {
    for (const path of LEGACY) {
      const res = await middleware(req('leden.bronsgroen.be', path));
      expect(snapshot(res)).toEqual({ status: 200, location: null, rewrite: null, next: '1' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(LEGACY)('get a 404 on an unknown tenant host: %s', async (path) => {
    enable();
    resolverReturns(404);
    const res = await middleware(req('unknown.opencoop.be', path));
    expect(res.status).toBe(404);
    expect(res.headers.get('x-middleware-next')).toBeNull();
  });

  it.each(LEGACY)('get a 503 while the resolver is down: %s', async (path) => {
    enable();
    resolverReturns(500);
    const res = await middleware(req('leden.bronsgroen.be', path));
    expect(res.status).toBe(503);
  });
});

describe('flag on, resolver unavailable', () => {
  async function expect503(path = '/nl/login') {
    const res = await middleware(req('leden.bronsgroen.be', path));
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('30');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.headers.get('location')).toBeNull();
  }

  beforeEach(enable);

  it('500', async () => {
    resolverReturns(500, { coopSlug: 'bronsgroen', kind: 'custom' });
    await expect503();
  });

  it('fetch throws', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('fetch failed');
    });
    await expect503();
  });

  it('timeout', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise(() => {}));
      const pending = middleware(req('leden.bronsgroen.be', '/nl'));
      await jest.advanceTimersByTimeAsync(1600);
      const res = await pending;
      expect(res.status).toBe(503);
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('API_URL unset', async () => {
    delete process.env.API_URL;
    resolverReturns(200, { coopSlug: 'bronsgroen', kind: 'custom' });
    await expect503();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HOST_RESOLVER_SECRET unset', async () => {
    delete process.env.HOST_RESOLVER_SECRET;
    resolverReturns(200, { coopSlug: 'bronsgroen', kind: 'custom' });
    await expect503('/');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('flag on, invalid hosts', () => {
  it.each(['bad_host.example.org', 'user@leden.bronsgroen.be', 'lédén.bronsgroen.be', ''])(
    '%p gets a 404 without a resolver call',
    async (host) => {
      enable();
      const res = await middleware(req(host, '/nl/login'));
      expect(res.status).toBe(404);
      expect(res.headers.get('x-middleware-rewrite')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('flag on, host header handling', () => {
  beforeEach(() => {
    enable();
    resolverReturns(200, { coopSlug: 'bronsgroen', kind: 'custom' });
  });

  function resolvedHost(): string | null {
    const [url] = fetchMock.mock.calls[0] as [string];
    return new URL(url).searchParams.get('host');
  }

  it('ignores X-Forwarded-Host that names a tenant on a platform Host', async () => {
    const res = await middleware(
      req('opencoop.be', '/nl/login', { 'x-forwarded-host': 'leden.bronsgroen.be' }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.headers.get('x-middleware-rewrite')).toBe('https://opencoop.be/nl/login');
  });

  it('ignores X-Forwarded-Host that names the platform on a tenant Host', async () => {
    await middleware(
      req('leden.bronsgroen.be', '/nl/login', { 'x-forwarded-host': 'opencoop.be' }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(resolvedHost()).toBe('leden.bronsgroen.be');
  });

  it('normalises the Host before the lookup', async () => {
    await middleware(req('LEDEN.Bronsgroen.BE.:443', '/nl'));
    expect(resolvedHost()).toBe('leden.bronsgroen.be');
  });

  it('calls API_URL/hosts/resolve with the secret header', async () => {
    await middleware(req('leden.bronsgroen.be', '/nl'));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url.startsWith(`${API}/hosts/resolve?host=`)).toBe(true);
    expect((init.headers as Record<string, string>)['x-opencoop-resolver-secret']).toBe(SECRET);
    expect(init.cache).toBe('no-store');
  });
});

describe('matcher', () => {
  // Next compiles the matcher with path-to-regexp; this plain RegExp is close
  // enough to show which paths reach the middleware at all.
  const matches = (path: string) =>
    config.matcher.some((pattern) => new RegExp(`^${pattern}$`).test(path));

  it.each([
    '/',
    '/nl',
    '/logo.png',
    '/nl/other-coop/x.y/login',
    '/api/health',
    '/%6e%6c/x',
    '/_nextx/other-coop',
    '/_vercelx/x',
    '/_next',
  ])('lets %s in, so a tenant host can check it', (path) => expect(matches(path)).toBe(true));

  it.each(['/_next/static/chunks/a.js', '/_vercel/insights/script.js'])('keeps %s out', (path) =>
    expect(matches(path)).toBe(false),
  );
});
