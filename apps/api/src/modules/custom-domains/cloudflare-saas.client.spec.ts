import {
  CloudflareSaasClient,
  CloudflareSaasClientOptions,
  parseRetryAfter,
} from './cloudflare-saas.client';
import {
  CloudflareSaasClientError,
  CloudflareSaasConfigError,
  CloudflareSaasConflictError,
  CloudflareSaasDisabledError,
  CloudflareSaasError,
  CloudflareSaasNetworkError,
  CloudflareSaasNotFoundError,
  CloudflareSaasRateLimitError,
  CloudflareSaasResponseError,
  CloudflareSaasServerError,
  CloudflareSaasValidationError,
} from './cloudflare-saas.errors';

// Network guard: no test may reach the real fetch.
const realFetch = globalThis.fetch;
const fetchGuard = jest.fn(() => {
  throw new Error('real fetch is forbidden in tests');
});
beforeAll(() => {
  globalThis.fetch = fetchGuard as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});
afterEach(() => {
  expect(fetchGuard).not.toHaveBeenCalled();
});

const BASE = 'https://cf.test/client/v4';
const ENV: NodeJS.ProcessEnv = {
  CLOUDFLARE_SAAS_ENABLED: 'true',
  CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
  CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
  CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
};
const COLLECTION = `${BASE}/zones/zone123/custom_hostnames`;

type FetchMock = jest.Mock<Promise<Response>, [string, RequestInit]>;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function ok(result: unknown, extra: Record<string, unknown> = {}): Response {
  return json(200, { success: true, errors: [], messages: [], result, ...extra });
}

function setup(fetchMock: FetchMock, opts: Partial<CloudflareSaasClientOptions> = {}) {
  const sleep = jest.fn(async (_ms: number) => undefined);
  const logger = { warn: jest.fn(), debug: jest.fn() };
  const client = new CloudflareSaasClient({
    env: ENV,
    apiBase: BASE,
    fetch: fetchMock as unknown as typeof fetch,
    sleep,
    logger,
    ...opts,
  });
  return { client, sleep, logger };
}

const CF_HOSTNAME = {
  id: 'abc123',
  hostname: 'leden.example.be',
  status: 'pending',
  ssl: {
    id: 'ssl-1',
    status: 'pending_validation',
    method: 'http',
    type: 'dv',
    validation_records: [
      {
        status: 'pending',
        http_url: 'http://leden.example.be/.well-known/acme-challenge/tok',
        http_body: 'acme-body',
        emails: ['admin@example.be'],
      },
      { txt_name: '_acme-challenge.leden.example.be', txt_value: 'txt-value' },
    ],
    validation_errors: [{ message: 'caa_error: blocked by CAA' }],
  },
  verification_errors: ['custom hostname does not CNAME to this zone.'],
  ownership_verification: {
    type: 'txt',
    name: '_cf-custom-hostname.leden.example.be',
    value: 'ov-value',
  },
  ownership_verification_http: {
    http_url: 'http://leden.example.be/.well-known/cf-custom-hostname-challenge/abc123',
    http_body: 'ov-body',
  },
  custom_origin_server: 'acc.opencoop.be',
  created_at: '2026-12-02T10:00:00Z',
};

const MAPPED = {
  id: 'abc123',
  hostname: 'leden.example.be',
  status: 'pending',
  ssl: {
    id: 'ssl-1',
    status: 'pending_validation',
    method: 'http',
    type: 'dv',
    validationRecords: [
      {
        status: 'pending',
        httpUrl: 'http://leden.example.be/.well-known/acme-challenge/tok',
        httpBody: 'acme-body',
      },
      { txtName: '_acme-challenge.leden.example.be', txtValue: 'txt-value' },
    ],
    validationErrors: ['caa_error: blocked by CAA'],
  },
  verificationErrors: ['custom hostname does not CNAME to this zone.'],
  ownershipVerification: {
    type: 'txt',
    name: '_cf-custom-hostname.leden.example.be',
    value: 'ov-value',
  },
  ownershipVerificationHttp: {
    httpUrl: 'http://leden.example.be/.well-known/cf-custom-hostname-challenge/abc123',
    httpBody: 'ov-body',
  },
  customOriginServer: 'acc.opencoop.be',
  createdAt: '2026-12-02T10:00:00Z',
};

const ALL_METHODS: Array<[string, (c: CloudflareSaasClient) => Promise<unknown>]> = [
  // Invalid inputs on purpose: the flag and config checks must come first.
  ['createCustomHostname', (c) => c.createCustomHostname('example.com')],
  ['getCustomHostname', (c) => c.getCustomHostname('')],
  ['listCustomHostnames', (c) => c.listCustomHostnames({ page: -1 })],
  ['deleteCustomHostname', (c) => c.deleteCustomHostname('')],
];

describe('CloudflareSaasClient flag and config', () => {
  // Only the exact trimmed value 'true' enables; 'TRUE ' stays off (case-sensitive).
  const disabledEnvs: Array<[string, NodeJS.ProcessEnv]> = [
    ['unset', { ...ENV, CLOUDFLARE_SAAS_ENABLED: undefined }],
    ['false', { ...ENV, CLOUDFLARE_SAAS_ENABLED: 'false' }],
    ['TRUE ', { ...ENV, CLOUDFLARE_SAAS_ENABLED: 'TRUE ' }],
  ];

  for (const [label, env] of disabledEnvs) {
    it.each(ALL_METHODS)(`flag ${label}: %s throws Disabled with no fetch`, async (_n, call) => {
      const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
      const { client } = setup(fetchMock, { env });
      await expect(call(client)).rejects.toBeInstanceOf(CloudflareSaasDisabledError);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  }

  it('reads the flag per call', async () => {
    const env: NodeJS.ProcessEnv = { ...ENV, CLOUDFLARE_SAAS_ENABLED: 'false' };
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock, { env });
    await expect(client.getCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasDisabledError,
    );
    env.CLOUDFLARE_SAAS_ENABLED = 'true';
    await expect(client.getCustomHostname('abc123')).resolves.toMatchObject({ id: 'abc123' });
  });

  it.each(ALL_METHODS)('missing config: %s throws Config with names', async (_n, call) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock, { env: { CLOUDFLARE_SAAS_ENABLED: 'true' } });
    const err = await call(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasConfigError);
    expect((err as CloudflareSaasConfigError).missing).toEqual([
      'CLOUDFLARE_SAAS_ZONE_ID',
      'CLOUDFLARE_SAAS_API_TOKEN',
      'CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER',
    ]);
    expect((err as CloudflareSaasConfigError).code).toBe('config');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Without an origin, Cloudflare would send the new host to the zone's fallback origin (prod).
  it.each([
    ['unset', undefined],
    ['empty', '  '],
    ['a URL', 'https://acc.opencoop.be'],
    ['with a port', 'acc.opencoop.be:443'],
    ['with a path', 'acc.opencoop.be/x'],
    ['a wildcard', '*.opencoop.be'],
    ['off-platform', 'acc.example.com'],
    ['a look-alike', 'acc.notopencoop.be'],
    ['an IP address', '10.0.0.1'],
  ])('enabled with origin %s: create is refused with no fetch', async (_label, origin) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock, {
      env: { ...ENV, CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: origin },
    });
    const err = await client.createCustomHostname('leden.example.be').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasConfigError);
    expect((err as CloudflareSaasConfigError).missing).toEqual([
      'CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('flag off with no origin stays Disabled, not Config', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock, {
      env: {
        ...ENV,
        CLOUDFLARE_SAAS_ENABLED: 'false',
        CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: undefined,
      },
    });
    await expect(client.createCustomHostname('leden.example.be')).rejects.toBeInstanceOf(
      CloudflareSaasDisabledError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('can be constructed with no options (Nest @Optional) and stays inert', async () => {
    const saved = process.env.CLOUDFLARE_SAAS_ENABLED;
    delete process.env.CLOUDFLARE_SAAS_ENABLED;
    try {
      const client = new CloudflareSaasClient();
      await expect(client.listCustomHostnames()).rejects.toBeInstanceOf(
        CloudflareSaasDisabledError,
      );
    } finally {
      if (saved !== undefined) process.env.CLOUDFLARE_SAAS_ENABLED = saved;
    }
  });
});

describe('CloudflareSaasClient success mapping', () => {
  it('createCustomHostname posts the HTTP DV request and maps the result', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock);

    const result = await client.createCustomHostname('  Leden.Example.BE ');

    expect(result).toEqual(MAPPED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(COLLECTION);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: 'Bearer test-token-0000000000',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      hostname: 'leden.example.be',
      custom_origin_server: 'acc.opencoop.be',
      ssl: {
        method: 'http',
        type: 'dv',
        settings: { min_tls_version: '1.2', http2: 'on', tls_1_3: 'on' },
        bundle_method: 'ubiquitous',
        wildcard: false,
      },
    });
  });

  it('createCustomHostname sends the per-environment origin, trimmed and lower-cased', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock, {
      env: { ...ENV, CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: ' Proxy-Fallback.OpenCoop.be ' },
    });
    await client.createCustomHostname('leden.example.be');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.custom_origin_server).toBe('proxy-fallback.opencoop.be');
    expect(body.ssl.method).toBe('http');
  });

  it('createCustomHostname passes minTlsVersion and custom metadata', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock);
    await client.createCustomHostname('leden.example.be', {
      minTlsVersion: '1.3',
      customMetadata: { coopId: 'coop-1' },
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.ssl.settings.min_tls_version).toBe('1.3');
    expect(body.custom_metadata).toEqual({ coopId: 'coop-1' });
    expect(body.custom_origin_server).toBe('acc.opencoop.be');
  });

  it('getCustomHostname GETs by id without a body', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock);
    await expect(client.getCustomHostname('abc-123')).resolves.toEqual(MAPPED);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${COLLECTION}/abc-123`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({
      Authorization: 'Bearer test-token-0000000000',
      Accept: 'application/json',
    });
  });

  it('listCustomHostnames sends query params and maps pagination', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok([CF_HOSTNAME, { id: 'x' }, 'junk'], {
        result_info: { page: 2, per_page: 50, total_count: 51, total_pages: 2, count: 1 },
      }),
    );
    const { client } = setup(fetchMock);
    const list = await client.listCustomHostnames({
      hostname: 'leden.example.be',
      page: 2,
      perPage: 500,
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${COLLECTION}?hostname=leden.example.be&page=2&per_page=50`,
    );
    expect(list).toEqual({ items: [MAPPED], page: 2, perPage: 50, totalCount: 51, totalPages: 2 });
  });

  it('listCustomHostnames sends id on its own', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok([CF_HOSTNAME]),
    );
    const { client } = setup(fetchMock);
    await client.listCustomHostnames({ id: 'abc123' });
    expect(fetchMock.mock.calls[0][0]).toBe(`${COLLECTION}?id=abc123`);
  });

  it.each([
    ['hostname', { id: 'abc123', hostname: 'leden.example.be' }],
    ['page', { id: 'abc123', page: 2 }],
    ['perPage', { id: 'abc123', perPage: 10 }],
  ])('listCustomHostnames rejects id with %s, without fetching', async (_label, filter) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock);
    await expect(
      client.listCustomHostnames(
        filter as unknown as Parameters<typeof client.listCustomHostnames>[0],
      ),
    ).rejects.toBeInstanceOf(CloudflareSaasValidationError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('listCustomHostnames falls back when result_info is missing', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok([CF_HOSTNAME]),
    );
    const { client } = setup(fetchMock);
    const list = await client.listCustomHostnames();
    expect(fetchMock.mock.calls[0][0]).toBe(COLLECTION);
    expect(list).toEqual({ items: [MAPPED], page: 1, perPage: 1, totalCount: 1, totalPages: 1 });
  });

  it('deleteCustomHostname accepts the bare { id } body Cloudflare returns', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(200, { id: 'abc123' }),
    );
    const { client } = setup(fetchMock);
    await expect(client.deleteCustomHostname('abc123')).resolves.toEqual({
      id: 'abc123',
      alreadyGone: false,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${COLLECTION}/abc123`);
    expect(init.method).toBe('DELETE');
  });

  it('deleteCustomHostname also accepts an enveloped result', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok({ id: 'abc123' }),
    );
    const { client } = setup(fetchMock);
    await expect(client.deleteCustomHostname('abc123')).resolves.toEqual({
      id: 'abc123',
      alreadyGone: false,
    });
  });

  it('deleteCustomHostname still rejects an envelope with success: false', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(200, { success: false, errors: [{ code: 7, message: 'nope' }] }),
    );
    const { client } = setup(fetchMock);
    await expect(client.deleteCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasResponseError,
    );
  });

  it('tolerates missing and wrong-typed fields', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok({
        id: 'abc123',
        hostname: 'leden.example.be',
        status: 42,
        ssl: { status: 'active', validation_records: 'nope', validation_errors: null },
        verification_errors: [1, 'x'],
        ownership_verification: { type: 'txt' },
        ownership_verification_http: null,
      }),
    );
    const { client } = setup(fetchMock);
    await expect(client.getCustomHostname('abc123')).resolves.toEqual({
      id: 'abc123',
      hostname: 'leden.example.be',
      status: 'unknown',
      ssl: {
        id: null,
        status: 'active',
        method: null,
        type: null,
        validationRecords: [],
        validationErrors: [],
      },
      verificationErrors: ['x'],
      ownershipVerification: null,
      ownershipVerificationHttp: null,
      customOriginServer: null,
      createdAt: null,
    });
  });

  it('throws ResponseError when the result has no id', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok({ hostname: 'leden.example.be' }),
    );
    const { client } = setup(fetchMock);
    await expect(client.getCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasResponseError,
    );
  });
});

describe('CloudflareSaasClient error mapping', () => {
  const cases: Array<[string, Response, new (...args: never[]) => CloudflareSaasError]> = [
    [
      '400 with CF errors',
      json(400, { success: false, errors: [{ code: 1435, message: 'Invalid id', extra: 1 }] }),
      CloudflareSaasClientError,
    ],
    [
      '409 duplicate hostname',
      json(409, { success: false, errors: [{ code: 1406, message: 'Duplicate' }] }),
      CloudflareSaasConflictError,
    ],
    ['404', json(404, { success: false, errors: [] }), CloudflareSaasNotFoundError],
    ['500', json(500, { success: false, errors: [] }), CloudflareSaasServerError],
    [
      '2xx with success:false',
      json(200, { success: false, errors: [{ code: 7, message: 'nope' }] }),
      CloudflareSaasResponseError,
    ],
    ['invalid JSON', new Response('<html>oops', { status: 200 }), CloudflareSaasResponseError],
  ];

  it.each(cases)('maps %s', async (_label, response, ErrorClass) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(
      async () => response,
    );
    const { client } = setup(fetchMock, { maxRetries: 0 });
    const err = await client.getCustomHostname('abc123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErrorClass);
  });

  it('keeps only code and message from CF errors', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(400, { success: false, errors: [{ code: 1435, message: 'Invalid id', extra: 1 }] }),
    );
    const { client } = setup(fetchMock);
    const err = (await client
      .createCustomHostname('leden.example.be')
      .catch((e: unknown) => e)) as CloudflareSaasClientError;
    expect(err).toBeInstanceOf(CloudflareSaasClientError);
    expect(err).not.toBeInstanceOf(CloudflareSaasNotFoundError);
    expect(err).not.toBeInstanceOf(CloudflareSaasConflictError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('client');
    expect(err.errors).toEqual([{ code: 1435, message: 'Invalid id' }]);
    expect(err.message).toContain('[1435] Invalid id');
    expect(err.toJSON()).toEqual({
      name: 'CloudflareSaasClientError',
      code: 'client',
      message: err.message,
      status: 400,
      errors: [{ code: 1435, message: 'Invalid id' }],
    });
  });

  it('409 / 1406 on create is a typed conflict, not retried', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(409, {
        success: false,
        errors: [{ code: 1406, message: 'Duplicate custom hostname found.' }],
      }),
    );
    const { client, sleep } = setup(fetchMock);
    const err = (await client
      .createCustomHostname('leden.example.be')
      .catch((e: unknown) => e)) as CloudflareSaasConflictError;
    expect(err).toBeInstanceOf(CloudflareSaasConflictError);
    expect(err).toBeInstanceOf(CloudflareSaasClientError);
    expect(err.status).toBe(409);
    expect(err.code).toBe('conflict');
    expect(err.duplicateHostname).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('404 is a not_found client error', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(404, { success: false, errors: [] }),
    );
    const { client } = setup(fetchMock);
    const err = (await client.getCustomHostname('abc123').catch((e: unknown) => e)) as
      | CloudflareSaasNotFoundError
      | undefined;
    expect(err).toBeInstanceOf(CloudflareSaasClientError);
    expect(err?.status).toBe(404);
    expect(err?.code).toBe('not_found');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('429 exposes Retry-After seconds', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(429, { success: false, errors: [] }, { 'Retry-After': '12' }),
    );
    const { client } = setup(fetchMock, { maxRetries: 0 });
    const err = (await client
      .getCustomHostname('abc123')
      .catch((e: unknown) => e)) as CloudflareSaasRateLimitError;
    expect(err).toBeInstanceOf(CloudflareSaasRateLimitError);
    expect(err.retryAfterSeconds).toBe(12);
    expect(err.status).toBe(429);
  });

  it('parseRetryAfter handles seconds, HTTP-date and junk', () => {
    const now = Date.parse('Wed, 02 Dec 2026 10:00:00 GMT');
    expect(parseRetryAfter('5', now)).toBe(5);
    expect(parseRetryAfter('Wed, 02 Dec 2026 10:00:30 GMT', now)).toBe(30);
    expect(parseRetryAfter('Wed, 02 Dec 2026 09:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeNull();
    expect(parseRetryAfter('1.5', now)).toBeNull();
    expect(parseRetryAfter('-3', now)).toBeNull();
    expect(parseRetryAfter('2026-12-02T10:00:30Z', now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });
});

describe('CloudflareSaasClient retries', () => {
  it('get retries on 503 then succeeds, with exponential backoff', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValueOnce(json(503, { success: false, errors: [] }))
      .mockResolvedValueOnce(json(503, { success: false, errors: [] }))
      .mockResolvedValueOnce(ok(CF_HOSTNAME));
    const { client, sleep } = setup(fetchMock, { baseDelayMs: 100 });
    await expect(client.getCustomHostname('abc123')).resolves.toEqual(MAPPED);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    const [first, second] = sleep.mock.calls.map(([ms]) => ms);
    expect(first).toBeGreaterThanOrEqual(50);
    expect(first).toBeLessThanOrEqual(100);
    expect(second).toBeGreaterThanOrEqual(100);
    expect(second).toBeLessThanOrEqual(200);
  });

  it('caps backoff at 30s', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValueOnce(json(500, { success: false, errors: [] }))
      .mockResolvedValueOnce(ok(CF_HOSTNAME));
    const { client, sleep } = setup(fetchMock, { baseDelayMs: 1_000_000 });
    await client.getCustomHostname('abc123');
    expect(sleep).toHaveBeenCalledWith(30_000);
  });

  it('uses Retry-After on 429, capped at 60s', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValueOnce(json(429, { success: false, errors: [] }, { 'Retry-After': '7' }))
      .mockResolvedValueOnce(json(429, { success: false, errors: [] }, { 'Retry-After': '999' }))
      .mockResolvedValueOnce(ok([]));
    const { client, sleep } = setup(fetchMock);
    await client.listCustomHostnames();
    expect(sleep.mock.calls).toEqual([[7000], [60_000]]);
  });

  it('uses Retry-After on 503 too', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockResolvedValueOnce(json(503, { success: false, errors: [] }, { 'Retry-After': '3' }))
      .mockResolvedValueOnce(ok(CF_HOSTNAME));
    const { client, sleep } = setup(fetchMock);
    await client.getCustomHostname('abc123');
    expect(sleep.mock.calls).toEqual([[3000]]);
  });

  it.each([
    [Number.NaN, 1],
    [Number.POSITIVE_INFINITY, 1],
    [-1, 1],
    [2.7, 3],
    [100, 6],
  ])('clamps maxRetries %p to %p attempts', async (maxRetries, attempts) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(503, { success: false, errors: [] }),
    );
    const { client } = setup(fetchMock, { maxRetries });
    await expect(client.getCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasServerError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(attempts);
  });

  it('gives up after maxRetries', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(503, { success: false, errors: [] }),
    );
    const { client, sleep } = setup(fetchMock, { maxRetries: 2 });
    await expect(client.getCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasServerError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 4xx', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(400, { success: false, errors: [] }),
    );
    const { client, sleep } = setup(fetchMock);
    await expect(client.getCustomHostname('abc123')).rejects.toBeInstanceOf(
      CloudflareSaasClientError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('create is not retried on 503', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(503, { success: false, errors: [] }),
    );
    const { client, sleep } = setup(fetchMock);
    await expect(client.createCustomHostname('leden.example.be')).rejects.toBeInstanceOf(
      CloudflareSaasServerError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('create is not retried on a network error', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () => {
      throw new TypeError('fetch failed');
    });
    const { client } = setup(fetchMock);
    const err = (await client
      .createCustomHostname('leden.example.be')
      .catch((e: unknown) => e)) as CloudflareSaasNetworkError;
    expect(err).toBeInstanceOf(CloudflareSaasNetworkError);
    expect(err.timedOut).toBe(false);
    expect(err.message).toContain('TypeError: fetch failed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('get retries a network error', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(ok(CF_HOSTNAME));
    const { client, sleep } = setup(fetchMock);
    await expect(client.getCustomHostname('abc123')).resolves.toEqual(MAPPED);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('times out an attempt with AbortController', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('This operation was aborted', 'AbortError')),
          );
        }),
    );
    const { client, sleep } = setup(fetchMock, { timeoutMs: 5, maxRetries: 1 });
    const err = (await client
      .getCustomHostname('abc123')
      .catch((e: unknown) => e)) as CloudflareSaasNetworkError;
    expect(err).toBeInstanceOf(CloudflareSaasNetworkError);
    expect(err.timedOut).toBe(true);
    expect(err.code).toBe('network');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });
});

describe('CloudflareSaasClient secret handling', () => {
  const SECRET_ENV = { ...ENV, CLOUDFLARE_SAAS_API_TOKEN: 'test-token-SECRET123' };

  function assertNoSecret(err: unknown, logger: { warn: jest.Mock; debug: jest.Mock }) {
    expect(err).toBeInstanceOf(CloudflareSaasError);
    const e = err as CloudflareSaasError;
    for (const text of [String(e), e.message, JSON.stringify(e), e.stack ?? '']) {
      expect(text).not.toContain('SECRET123');
    }
    expect(JSON.stringify(e)).not.toContain('Bearer');
    for (const call of [...logger.warn.mock.calls, ...logger.debug.mock.calls]) {
      for (const arg of call) expect(String(arg)).not.toContain('SECRET123');
    }
  }

  it('redacts the token from CF error messages, across retries', async () => {
    const echo = {
      success: false,
      errors: [
        {
          code: 10000,
          message: 'Authentication error for Bearer test-token-SECRET123 (test-token-SECRET123)',
        },
      ],
    };
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(503, echo),
    );
    const { client, logger } = setup(fetchMock, { env: SECRET_ENV });
    const err = await client.getCustomHostname('abc123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasServerError);
    expect((err as CloudflareSaasServerError).errors[0].message).toContain('[REDACTED]');
    expect(logger.warn).toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalled();
    assertNoSecret(err, logger);
  });

  it('redacts the token from a thrown fetch error', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () => {
      throw new Error(
        'connect failed; headers Authorization: Bearer test-token-SECRET123 token=test-token-SECRET123',
      );
    });
    const { client, logger } = setup(fetchMock, { env: SECRET_ENV });
    const err = await client.getCustomHostname('abc123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasNetworkError);
    expect(Object.prototype.hasOwnProperty.call(err, 'cause')).toBe(false);
    expect((err as Error).message).toContain('[REDACTED]');
    assertNoSecret(err, logger);
  });

  it('redacts a whole token even when the Bearer pattern would stop early', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () => {
      throw new TypeError('"Bearer test-token-SECRET123" is an invalid header value');
    });
    const { client, logger } = setup(fetchMock, { env: SECRET_ENV });
    const err = await client.getCustomHostname('abc123').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasNetworkError);
    assertNoSecret(err, logger);
  });

  it('never logs request bodies or headers', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client, logger } = setup(fetchMock, { env: SECRET_ENV });
    await client.createCustomHostname('leden.example.be', { customMetadata: { k: 'meta-v' } });
    const logged = JSON.stringify([...logger.warn.mock.calls, ...logger.debug.mock.calls]);
    expect(logged).not.toContain('SECRET123');
    expect(logged).not.toContain('Authorization');
    expect(logged).not.toContain('meta-v');
    expect(logged).toContain('POST /zones/zone123/custom_hostnames -> 200 (attempt 1)');
  });
});

describe('CloudflareSaasClient request safety', () => {
  it('never follows redirects with the token', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock);
    await client.getCustomHostname('abc123');
    expect(fetchMock.mock.calls[0][1].redirect).toBe('error');
  });

  it('treats a 404 on a retried DELETE as already gone', async () => {
    const fetchMock: FetchMock = jest
      .fn<Promise<Response>, [string, RequestInit]>()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce(
        json(404, { success: false, errors: [{ code: 1436, message: 'gone' }] }),
      );
    const { client } = setup(fetchMock);
    await expect(client.deleteCustomHostname('abc123')).resolves.toEqual({
      id: 'abc123',
      alreadyGone: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats a 404 on the first DELETE attempt the same way', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(404, { success: false, errors: [{ code: 1436, message: 'not found' }] }),
    );
    const { client } = setup(fetchMock);
    await expect(client.deleteCustomHostname('abc123')).resolves.toEqual({
      id: 'abc123',
      alreadyGone: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['..', '.', 'a/b', '%2e%2e', '', 'x'.repeat(65), ' abc123', 'abc_123'])(
    'rejects custom hostname id %j for get and delete, without fetching',
    async (id) => {
      const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
      const { client } = setup(fetchMock);
      await expect(client.getCustomHostname(id)).rejects.toBeInstanceOf(
        CloudflareSaasValidationError,
      );
      await expect(client.deleteCustomHostname(id)).rejects.toBeInstanceOf(
        CloudflareSaasValidationError,
      );
      await expect(client.listCustomHostnames({ id })).rejects.toBeInstanceOf(
        CloudflareSaasValidationError,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('accepts a UUID id', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      ok(CF_HOSTNAME),
    );
    const { client } = setup(fetchMock);
    await client.getCustomHostname('24c8c68e-bec2-49b6-868e-f06373780630');
    expect(fetchMock.mock.calls[0][0]).toBe(`${COLLECTION}/24c8c68e-bec2-49b6-868e-f06373780630`);
  });

  it('does not retry a rate-limited create', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>(async () =>
      json(429, { success: false, errors: [] }, { 'retry-after': '1' }),
    );
    const { client, sleep } = setup(fetchMock);
    await expect(client.createCustomHostname('leden.example.be')).rejects.toBeInstanceOf(
      CloudflareSaasRateLimitError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('CloudflareSaasClient hostname validation', () => {
  it.each([
    ['apex', 'example.com'],
    ['wildcard', '*.example.com'],
    ['invalid chars', 'le_den.example.be'],
    ['spaces', 'leden example.be'],
    ['empty label', 'leden..example.be'],
    ['leading hyphen', '-leden.example.be'],
    ['trailing dot', 'leden.example.be.'],
    ['IP address', '10.0.0.1'],
    ['too long', `${Array(5).fill('a'.repeat(60)).join('.')}.be`],
    ['empty', '   '],
    ['the origin itself', 'acc.opencoop.be'],
  ])('rejects %s with no fetch', async (_label, hostname) => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock);
    const err = await client.createCustomHostname(hostname).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CloudflareSaasValidationError);
    expect((err as CloudflareSaasValidationError).code).toBe('validation');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid list paging with no fetch', async () => {
    const fetchMock: FetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
    const { client } = setup(fetchMock);
    await expect(client.listCustomHostnames({ perPage: 0 })).rejects.toBeInstanceOf(
      CloudflareSaasValidationError,
    );
    await expect(client.listCustomHostnames({ page: 1.5 })).rejects.toBeInstanceOf(
      CloudflareSaasValidationError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
