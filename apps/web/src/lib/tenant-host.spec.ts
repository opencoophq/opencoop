/** @jest-environment node */
import fs from 'node:fs';
import path from 'node:path';
import {
  isLegacySkippedPath,
  TENANT_STATIC_DIRS,
  isTenantStaticPath,
  TENANT_PASSTHROUGH_SEGMENTS,
  customDomainsEnabled,
  isAllowedTenantTarget,
  platformExtraHosts,
  resolveTenantHost,
  tenantNotFoundPage,
  tenantRewritePath,
  tenantUnavailablePage,
} from './tenant-host';

const LOCALES = ['nl', 'en', 'fr', 'de'] as const;
const SECRET = 'test-resolver-secret-0123456789abcdef';
const API = 'http://api.internal:3001';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('tenantRewritePath', () => {
  it.each([
    ['/nl', '/nl/bronsgroen'],
    ['/nl/', '/nl/bronsgroen'],
    ['/fr', '/fr/bronsgroen'],
    ['/nl/login', '/nl/bronsgroen/login'],
    ['/nl/register', '/nl/bronsgroen/register'],
    ['/en/magic-link', '/en/bronsgroen/magic-link'],
    ['/nl/claim', '/nl/bronsgroen/claim'],
    ['/nl/laadpas', '/nl/bronsgroen/laadpas'],
    ['/nl/vrijwilligers', '/nl/bronsgroen/vrijwilligers'],
    ['/nl/login/', '/nl/bronsgroen/login/'],
    ['/nl/zomeractie', '/nl/bronsgroen/zomeractie'],
    ['/nl/zomeractie/register', '/nl/bronsgroen/zomeractie/register'],
    ['/nl/caf%C3%A9/a%2Fb', '/nl/bronsgroen/caf%C3%A9/a%2Fb'],
    // Another coop's slug is nested under the resolved coop (a channel lookup
    // that 404s); it never reaches the other coop's pages.
    ['/nl/other-coop/login', '/nl/bronsgroen/other-coop/login'],
    ['/nl/other-coop', '/nl/bronsgroen/other-coop'],
  ])('%s ⇒ %s', (path, expected) => {
    expect(tenantRewritePath(path, 'bronsgroen', LOCALES)).toBe(expected);
  });

  it.each(['/nl/bronsgroen', '/nl/bronsgroen/', '/nl/bronsgroen/login', '/de/bronsgroen/x/y'])(
    'leaves the own coop path %s unchanged',
    (path) => {
      expect(tenantRewritePath(path, 'bronsgroen', LOCALES)).toBeNull();
    },
  );

  it.each(TENANT_PASSTHROUGH_SEGMENTS.map((segment) => [segment]))(
    'leaves the passthrough segment %s unchanged',
    (segment) => {
      expect(tenantRewritePath(`/nl/${segment}`, 'bronsgroen', LOCALES)).toBeNull();
      expect(tenantRewritePath(`/en/${segment}/x`, 'bronsgroen', LOCALES)).toBeNull();
    },
  );

  it('does not treat a segment that only starts with the slug as the own coop', () => {
    expect(tenantRewritePath('/nl/bronsgroen-x', 'bronsgroen', LOCALES)).toBe(
      '/nl/bronsgroen/bronsgroen-x',
    );
  });

  it('works on the pathname only; a query string is not part of it', () => {
    const url = new URL('https://leden.bronsgroen.be/nl/register?x=1');
    expect(tenantRewritePath(url.pathname, 'bronsgroen', LOCALES)).toBe('/nl/bronsgroen/register');
  });

  it('returns null without a known locale prefix', () => {
    expect(tenantRewritePath('/login', 'bronsgroen', LOCALES)).toBeNull();
    expect(tenantRewritePath('/', 'bronsgroen', LOCALES)).toBeNull();
    expect(tenantRewritePath('/NL/login', 'bronsgroen', LOCALES)).toBeNull();
  });
});

describe('isAllowedTenantTarget', () => {
  it.each([
    ['/nl/bronsgroen', true],
    ['/nl/bronsgroen/login', true],
    ['/nl/dashboard', true],
    ['/nl/dashboard/shares', true],
    ['/nl', false],
    ['/nl/', false],
    ['/nl/other-coop/login', false],
    ['/bronsgroen', false],
    ['/xx/bronsgroen', false],
  ])('%s ⇒ %s', (path, allowed) => {
    expect(isAllowedTenantTarget(path, 'bronsgroen', LOCALES)).toBe(allowed);
  });
});

describe('customDomainsEnabled', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['false', false],
    ['1', false],
    ['TRUE', false],
    [' true', false],
    ['true', true],
  ])('%p ⇒ %p', (value, expected) => {
    expect(customDomainsEnabled({ CUSTOM_DOMAINS_ENABLED: value })).toBe(expected);
  });
});

describe('platformExtraHosts', () => {
  it('returns the FRONTEND_URL hostname', () => {
    expect(platformExtraHosts({ FRONTEND_URL: 'https://staging.example.org:8443/x' })).toEqual([
      'staging.example.org',
    ]);
  });
  it('returns [] when unset or not a URL', () => {
    expect(platformExtraHosts({})).toEqual([]);
    expect(platformExtraHosts({ FRONTEND_URL: '' })).toEqual([]);
    expect(platformExtraHosts({ FRONTEND_URL: 'not a url' })).toEqual([]);
  });
});

describe('resolveTenantHost', () => {
  it('returns found for a valid 200 body and sends the secret header', async () => {
    const fetchImpl = jest.fn(async () =>
      jsonResponse(200, { coopSlug: 'bronsgroen', kind: 'custom' }),
    );
    const result = await resolveTenantHost('leden.bronsgroen.be', {
      apiUrl: API,
      secret: SECRET,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ status: 'found', coopSlug: 'bronsgroen', kind: 'custom' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API}/hosts/resolve?host=leden.bronsgroen.be`);
    expect((init.headers as Record<string, string>)['x-opencoop-resolver-secret']).toBe(SECRET);
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeDefined();
  });

  it('accepts kind alias', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(200, { coopSlug: 'a-b-1', kind: 'alias' }));
    await expect(
      resolveTenantHost('a-b-1.opencoop.be', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'found', coopSlug: 'a-b-1', kind: 'alias' });
  });

  it('URL-encodes the host', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(404, {}));
    await resolveTenantHost('a&b=c d', {
      apiUrl: `${API}/`,
      secret: SECRET,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe(`${API}/hosts/resolve?host=a%26b%3Dc%20d`);
  });

  it('returns not-found on 404', async () => {
    const fetchImpl = jest.fn(async () => jsonResponse(404, { message: 'nope' }));
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'not-found' });
  });

  it.each([500, 401, 403, 302, 201])('returns error on status %i', async (status) => {
    const fetchImpl = jest.fn(async () =>
      jsonResponse(status, { coopSlug: 'bronsgroen', kind: 'custom' }),
    );
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'error' });
  });

  it.each([
    [{ coopSlug: '../x', kind: 'custom' }],
    [{ coopSlug: 'Other', kind: 'custom' }],
    [{ coopSlug: 'a/b', kind: 'custom' }],
    [{ coopSlug: '', kind: 'custom' }],
    [{ coopSlug: 'bronsgroen' }],
    [{ coopSlug: 'bronsgroen', kind: 'platform' }],
    [{ coopSlug: 42, kind: 'custom' }],
    [null],
    ['bronsgroen'],
  ])('returns error for the 200 body %p', async (body) => {
    const fetchImpl = jest.fn(async () => jsonResponse(200, body));
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'error' });
  });

  it('returns error for a 200 body that is not JSON', async () => {
    const fetchImpl = jest.fn(async () => new Response('<html>', { status: 200 }));
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'error' });
  });

  it('returns error when fetch throws', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'error' });
  });

  it('returns error on timeout, even when fetch ignores the abort signal', async () => {
    let signal: AbortSignal | undefined;
    const fetchImpl = jest.fn((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    const started = Date.now();
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl: API,
        secret: SECRET,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 20,
      }),
    ).resolves.toEqual({ status: 'error' });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    [undefined, SECRET],
    ['', SECRET],
    ['api.internal:3001', SECRET],
    ['ftp://api.internal', SECRET],
    [API, undefined],
    [API, ''],
  ])('returns error without calling fetch for apiUrl %p / secret %p', async (apiUrl, secret) => {
    const fetchImpl = jest.fn();
    await expect(
      resolveTenantHost('x.example.org', {
        apiUrl,
        secret,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({ status: 'error' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('error pages', () => {
  it('404 page is static, no-store and noindex', () => {
    const { body, init } = tenantNotFoundPage();
    expect(init.status).toBe(404);
    expect(init.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    });
    expect(init.headers['retry-after']).toBeUndefined();
    expect(body).toContain('Niet gevonden');
    expect(body).toContain('Not found');
    expect(body).not.toMatch(/(src|href)=/);
  });

  it('503 page adds retry-after', () => {
    const { body, init } = tenantUnavailablePage();
    expect(init.status).toBe(503);
    expect(init.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'retry-after': '30',
    });
    expect(body).not.toMatch(/(src|href)=/);
  });
});

describe('isLegacySkippedPath', () => {
  it.each([
    '/api',
    '/api/x',
    '/apiary',
    '/_next/static/a.js',
    '/_vercel/x',
    '/logo.png',
    '/nl/a/b.c/d',
  ])('%s was skipped by the old matcher', (path) => expect(isLegacySkippedPath(path)).toBe(true));
  it.each(['/', '/nl', '/nl/bronsgroen/login', '/dashboard', '/xapi'])('%s was not', (path) =>
    expect(isLegacySkippedPath(path)).toBe(false),
  );
});

describe('isTenantStaticPath', () => {
  const LOCALES = ['nl', 'en', 'fr', 'de'];
  it.each(['/logo.png', '/robots.txt', '/sitemap.xml', '/marketing/hero.webp', '/legal/a_b-c.pdf'])(
    '%s is a static file',
    (path) => expect(isTenantStaticPath(path, LOCALES)).toBe(true),
  );
  it.each([
    '/nl/other-coop/x.y',
    '/nl/logo.png',
    '/%6e%6c/other-coop/x.y',
    '//nl/other-coop/x.y',
    '/a//b.png',
    '/../nl/x.y',
    '/./x.png',
    '/logo',
    '/',
    '/NL%2Fother/x.y',
    '/x.y/other-coop/login',
    '/NL/other-coop/a.b',
    '/nl./other-coop/login',
    '/marketing/sub/x.png',
    '/marketing/x',
    '/other/x.png',
  ])('%s is not', (path) => expect(isTenantStaticPath(path, LOCALES)).toBe(false));
});

describe('TENANT_STATIC_DIRS', () => {
  it('names folders that exist in apps/web/public', () => {
    for (const dir of TENANT_STATIC_DIRS) {
      expect(fs.statSync(path.join(__dirname, '..', '..', 'public', dir)).isDirectory()).toBe(true);
    }
  });
});
