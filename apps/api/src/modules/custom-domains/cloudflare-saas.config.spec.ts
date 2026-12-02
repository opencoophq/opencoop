import { DEFAULT_CLOUDFLARE_API_BASE, readCloudflareSaasConfig } from './cloudflare-saas.config';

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
        CLOUDFLARE_SAAS_API_TOKEN: 'test-token',
      }),
    ).toEqual({ enabled: false });
  });

  it('enables on "true" with surrounding whitespace and trims values', () => {
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: ' true ',
        CLOUDFLARE_SAAS_ZONE_ID: ' zone123 ',
        CLOUDFLARE_SAAS_API_TOKEN: ' test-token ',
      }),
    ).toEqual({
      enabled: true,
      ok: true,
      zoneId: 'zone123',
      apiToken: 'test-token',
      apiBase: DEFAULT_CLOUDFLARE_API_BASE,
    });
  });

  it('lists missing variable names only', () => {
    expect(readCloudflareSaasConfig({ CLOUDFLARE_SAAS_ENABLED: 'true' })).toEqual({
      enabled: true,
      ok: false,
      missing: ['CLOUDFLARE_SAAS_ZONE_ID', 'CLOUDFLARE_SAAS_API_TOKEN'],
    });
    expect(
      readCloudflareSaasConfig({
        CLOUDFLARE_SAAS_ENABLED: 'true',
        CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
        CLOUDFLARE_SAAS_API_TOKEN: '   ',
      }),
    ).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_API_TOKEN'] });
  });

  it.each(['zone/../x', 'zone 1', 'zone?x=1', 'zone%2F'])('rejects zone id %p', (zoneId) => {
    const cfg = readCloudflareSaasConfig({
      CLOUDFLARE_SAAS_ENABLED: 'true',
      CLOUDFLARE_SAAS_ZONE_ID: zoneId,
      CLOUDFLARE_SAAS_API_TOKEN: 'test-token',
    });
    expect(cfg).toEqual({ enabled: true, ok: false, missing: ['CLOUDFLARE_SAAS_ZONE_ID'] });
  });

  it('accepts an apiBase override and strips trailing slashes', () => {
    const cfg = readCloudflareSaasConfig({
      CLOUDFLARE_SAAS_ENABLED: 'true',
      CLOUDFLARE_SAAS_ZONE_ID: 'zone123',
      CLOUDFLARE_SAAS_API_TOKEN: 'test-token',
      CLOUDFLARE_SAAS_API_BASE: ' http://fake.local/client/v4// ',
    });
    expect(cfg).toMatchObject({ ok: true, apiBase: 'http://fake.local/client/v4' });
  });
});
