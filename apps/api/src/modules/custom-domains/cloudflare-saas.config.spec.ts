import { parseCustomOriginServer, readCloudflareSaasConfig } from './cloudflare-saas.config';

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

describe('readCloudflareSaasConfig', () => {
  it('is disabled by default', () => {
    expect(readCloudflareSaasConfig({})).toEqual({ enabled: false });
  });

  it.each(['false', 'TRUE', 'True', '1', 'yes', ''])('stays disabled for %p', (value) => {
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: value,
        CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
        CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
        CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
      }),
    ).toEqual({ enabled: false });
  });

  it('enables on "true" with surrounding whitespace and trims values', () => {
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: ' true ',
        CLOUDFLARE_SAAS_ZONE_ID: ' zone123 ',
        CLOUDFLARE_SAAS_API_TOKEN: ' test-token-0000000000 ',
        CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: ' ACC.opencoop.be ',
      }),
    ).toEqual({
      enabled: true,
      ok: true,
      zoneId: 'zone123',
      apiToken: 'test-token-0000000000',
      customOriginServer: 'acc.opencoop.be',
    });
  });

  it('lists missing variable names only', () => {
    expect(readCloudflareSaasConfig({ CLOUDFLARE_SAAS_ENABLED: 'true' })).toEqual({
      enabled: true,
      ok: false,
      missing: [
        'CLOUDFLARE_SAAS_ZONE_ID',
        'CLOUDFLARE_SAAS_API_TOKEN',
        'CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER',
      ],
    });
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: 'true',
        CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
        CLOUDFLARE_SAAS_API_TOKEN: '   ',
        CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
      }),
    ).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_API_TOKEN'] });
  });

  it.each(['zone/../x', 'zone 1', 'zone?x=1', 'zone%2F'])('rejects zone id %p', (zoneId) => {
    const cfg = readCloudflareSaasConfig({
      CLOUDFLARE_SAAS_ENABLED: 'true',
      CLOUDFLARE_SAAS_ZONE_ID: zoneId,
      CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
      CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
    });
    expect(cfg).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_ZONE_ID'] });
  });

  it.each([
    'test\ntoken-0000000000',
    'test token-0000000000',
    'test\u0000token-0000000000',
    'short',
  ])('rejects a token with whitespace, control characters or under 20 chars (%j)', (apiToken) => {
    const cfg = readCloudflareSaasConfig({
      CLOUDFLARE_SAAS_ENABLED: 'true',
      CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
      CLOUDFLARE_SAAS_API_TOKEN: apiToken,
      CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
    });
    expect(cfg).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_API_TOKEN'] });
  });

  it('does not read an API base from the environment', () => {
    const cfg = readCloudflareSaasConfig({
      CLOUDFLARE_SAAS_ENABLED: 'true',
      CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
      CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
      CLOUDFLARE_SAAS_API_BASE: 'http://elsewhere.test',
      CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: 'acc.opencoop.be',
    });
    expect(cfg).not.toHaveProperty('apiBase');
  });

  it.each(['acc.opencoop.be', 'opencoop.be', 'proxy-fallback.opencoop.be'])(
    'accepts platform origin %p',
    (origin) => {
      expect(parseCustomOriginServer(origin)).toBe(origin);
    },
  );

  it.each([
    undefined,
    '',
    '   ',
    'https://acc.opencoop.be',
    'acc.opencoop.be:443',
    'acc.opencoop.be/',
    'acc.opencoop.be.',
    '*.opencoop.be',
    'acc..opencoop.be',
    'acc.example.com',
    'acc.opencoop.eu',
    'acc.notopencoop.be',
    'opencoop.be.example.com',
    '10.0.0.1',
  ])('rejects origin %p', (origin) => {
    expect(parseCustomOriginServer(origin)).toBeNull();
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: 'true',
        CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
        CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
        CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER: origin,
      }),
    ).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER'] });
  });

  it('does not require an origin while disabled', () => {
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: 'false',
        CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
        CLOUDFLARE_SAAS_API_TOKEN: 'test-token-0000000000',
      }),
    ).toEqual({ enabled: false });
  });
});
