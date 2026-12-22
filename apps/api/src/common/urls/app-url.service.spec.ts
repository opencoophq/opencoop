import { ENTITLEMENT, NOT_ENTITLED_STATES } from '../../test-utils/pro-entitlement';
import {
  AppUrlService,
  type CoopUrlRef,
  DEFAULT_PLATFORM_URL,
  frontendUrlFromEnv,
  platformBaseUrlFromEnv,
  relyingPartyFromEnv,
} from './app-url.service';

describe('AppUrlService', () => {
  const original = process.env.FRONTEND_URL;
  const service = new AppUrlService();

  const setUrl = (value: string | undefined) => {
    if (value === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = value;
  };

  afterEach(() => setUrl(original));

  describe('platformBaseUrl', () => {
    it('defaults to http://localhost:3002 when unset', () => {
      setUrl(undefined);
      expect(DEFAULT_PLATFORM_URL).toBe('http://localhost:3002');
      expect(service.platformBaseUrl()).toBe('http://localhost:3002');
    });

    it('defaults when set to an empty string (same as the old `||` fallback)', () => {
      setUrl('');
      expect(service.platformBaseUrl()).toBe('http://localhost:3002');
    });

    it('returns FRONTEND_URL unchanged, trailing slash included', () => {
      setUrl('https://opencoop.be/');
      expect(service.platformBaseUrl()).toBe('https://opencoop.be/');
    });

    it('trims one trailing slash only when asked', () => {
      setUrl('https://opencoop.be/');
      expect(service.platformBaseUrl({ trimTrailingSlash: true })).toBe('https://opencoop.be');
      setUrl('https://opencoop.be//');
      expect(service.platformBaseUrl({ trimTrailingSlash: true })).toBe('https://opencoop.be/');
    });

    it('reads the environment on every call', () => {
      setUrl('https://a.example');
      expect(service.platformBaseUrl()).toBe('https://a.example');
      setUrl('https://b.example');
      expect(service.platformBaseUrl()).toBe('https://b.example');
    });
  });

  describe('forCoop / link', () => {
    it('returns the platform base URL for a coop without an active custom domain', () => {
      setUrl('https://acc.opencoop.be');
      expect(service.forCoop({ id: 'c1', slug: 'demo' })).toBe('https://acc.opencoop.be');
      expect(service.forCoop(null)).toBe('https://acc.opencoop.be');
      expect(service.forCoop()).toBe('https://acc.opencoop.be');
    });

    it('passes the trailing-slash option through', () => {
      setUrl('https://opencoop.be/');
      expect(service.forCoop({ id: 'c1' }, { trimTrailingSlash: true })).toBe(
        'https://opencoop.be',
      );
      expect(service.forCoop({ id: 'c1' })).toBe('https://opencoop.be/');
    });

    it('link() concatenates base and path without adding or removing a slash', () => {
      setUrl('https://opencoop.be');
      expect(service.link({ slug: 'demo' }, '/login')).toBe('https://opencoop.be/login');
      setUrl('https://opencoop.be/');
      expect(service.link({ slug: 'demo' }, '/login')).toBe('https://opencoop.be//login');
    });
  });

  describe('forCoop with a custom domain (CD-5)', () => {
    const originalFlag = process.env.CUSTOM_DOMAINS_ENABLED;
    const setFlag = (value: string | undefined) => {
      if (value === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
      else process.env.CUSTOM_DOMAINS_ENABLED = value;
    };
    const ACTIVE = {
      id: 'c1',
      slug: 'demo',
      customDomain: 'leden.example-coop.be',
      customDomainStatus: 'ACTIVE',
      active: true,
      ...ENTITLEMENT.pro,
    };
    /** Malformed refs (a loose caller at runtime); the type would refuse them. */
    const loose = (ref: Record<string, unknown>) => ref as unknown as CoopUrlRef;

    beforeEach(() => setUrl('https://opencoop.be/'));
    afterEach(() => setFlag(originalFlag));

    it('flag off: an ACTIVE coop gets the platform URL, byte for byte as before', () => {
      setFlag(undefined);
      expect(service.forCoop(ACTIVE)).toBe('https://opencoop.be/');
      expect(service.forCoop(ACTIVE, { trimTrailingSlash: true })).toBe('https://opencoop.be');
      expect(service.link(ACTIVE, '/nl/demo')).toBe('https://opencoop.be//nl/demo');
      setFlag('false');
      expect(service.forCoop(ACTIVE)).toBe('https://opencoop.be/');
    });

    it('flag on: an ACTIVE coop gets its own host, with no trailing slash', () => {
      setFlag('true');
      expect(service.forCoop(ACTIVE)).toBe('https://leden.example-coop.be');
      expect(service.forCoop(ACTIVE, { trimTrailingSlash: true })).toBe(
        'https://leden.example-coop.be',
      );
      expect(service.link(ACTIVE, '/nl/login')).toBe('https://leden.example-coop.be/nl/login');
    });

    it.each(['NONE', 'PENDING_DNS', 'PENDING_CERT', 'FAILED', 'active', '', null, undefined])(
      'flag on: status %p gets the platform URL',
      (status) => {
        setFlag('true');
        expect(service.forCoop(loose({ ...ACTIVE, customDomainStatus: status }))).toBe(
          'https://opencoop.be/',
        );
      },
    );

    it.each([
      ['missing', undefined],
      ['null', null],
      ['empty', ''],
      ['upper-case', 'Leden.Example-Coop.be'],
      ['with a port', 'leden.example-coop.be:8443'],
      ['with a trailing dot', 'leden.example-coop.be.'],
      ['with a path', 'leden.example-coop.be/x'],
      ['with userinfo', 'evil@leden.example-coop.be'],
      ['raw Unicode', 'leden.coöp.be'],
      ['an IP literal', '203.0.113.7'],
      ['the platform apex', 'opencoop.be'],
      ['a platform host', 'acc.opencoop.eu'],
      ['under a platform zone', 'demo.opencoop.be'],
    ])('flag on: a stored host that is %s gets the platform URL', (_label, customDomain) => {
      setFlag('true');
      expect(service.forCoop(loose({ ...ACTIVE, customDomain }))).toBe('https://opencoop.be/');
    });

    it.each([
      ['an inactive coop', { active: false }],
      ['a coop ref without active', { active: undefined }],
      ['a coop ref without plan', { plan: undefined }],
      ['a coop ref without subscription or trial', { subscription: undefined }],
    ])('flag on: %s gets the platform URL, as the resolver would 404', (_label, patch) => {
      setFlag('true');
      expect(service.forCoop(loose({ ...ACTIVE, ...patch }))).toBe('https://opencoop.be/');
    });

    it.each(NOT_ENTITLED_STATES)(
      'flag on: a coop on %s gets the platform URL, as the resolver would 404',
      (state) => {
        setFlag('true');
        expect(service.forCoop({ ...ACTIVE, ...ENTITLEMENT[state] })).toBe('https://opencoop.be/');
      },
    );

    it.each(['proInvoiced', 'proTrialRunning'] as const)(
      'flag on: a coop on %s gets its own host',
      (state) => {
        setFlag('true');
        expect(service.forCoop({ ...ACTIVE, ...ENTITLEMENT[state] })).toBe(
          'https://leden.example-coop.be',
        );
      },
    );

    it('flag on: a coop ref without custom-domain fields gets the platform URL', () => {
      setFlag('true');
      expect(service.forCoop({ id: 'c1', slug: 'demo' })).toBe('https://opencoop.be/');
      expect(service.forCoop(null)).toBe('https://opencoop.be/');
      expect(service.forCoop()).toBe('https://opencoop.be/');
    });

    it.each(['1', 'TRUE', 'True', 'yes', 'on', ' true', 'true '])(
      'CUSTOM_DOMAINS_ENABLED=%p is off',
      (flag) => {
        setFlag(flag);
        expect(service.forCoop(ACTIVE)).toBe('https://opencoop.be/');
      },
    );

    it('reads the flag on every call', () => {
      setFlag('true');
      expect(service.forCoop(ACTIVE)).toBe('https://leden.example-coop.be');
      setFlag(undefined);
      expect(service.forCoop(ACTIVE)).toBe('https://opencoop.be/');
    });
  });

  describe('allowedOrigins', () => {
    it('is the platform URL only', () => {
      setUrl('https://opencoop.be');
      expect(service.allowedOrigins()).toEqual(['https://opencoop.be']);
      setUrl(undefined);
      expect(service.allowedOrigins()).toEqual(['http://localhost:3002']);
    });
  });

  describe('platformOrigins', () => {
    it('lists the prod host on both zones as separate exact origins', () => {
      setUrl('https://opencoop.be/');
      expect(service.platformOrigins()).toEqual(['https://opencoop.be', 'https://opencoop.eu']);
    });

    it('lists the acc host on both zones', () => {
      setUrl('https://acc.opencoop.be');
      expect(service.platformOrigins()).toEqual([
        'https://acc.opencoop.be',
        'https://acc.opencoop.eu',
      ]);
    });

    it('maps an .eu FRONTEND_URL to its .be twin', () => {
      setUrl('https://acc.opencoop.eu');
      expect(service.platformOrigins()).toEqual([
        'https://acc.opencoop.eu',
        'https://acc.opencoop.be',
      ]);
    });

    it('adds no twin for a host outside the platform zones', () => {
      setUrl(undefined);
      expect(service.platformOrigins()).toEqual(['http://localhost:3002']);
      setUrl('https://notopencoop.be');
      expect(service.platformOrigins()).toEqual(['https://notopencoop.be']);
    });
  });

  describe('relyingParty', () => {
    it('derives rpId and origin from FRONTEND_URL', () => {
      setUrl('https://acc.opencoop.be/some/path');
      expect(service.relyingParty()).toEqual({
        rpId: 'acc.opencoop.be',
        origin: 'https://acc.opencoop.be',
      });
    });

    it('keeps the port in the origin and drops it from the rpId', () => {
      setUrl(undefined);
      expect(service.relyingParty()).toEqual({
        rpId: 'localhost',
        origin: 'http://localhost:3002',
      });
    });

    it('throws the same error as before for a non-absolute URL', () => {
      setUrl('opencoop.be');
      expect(() => service.relyingParty()).toThrow(
        'FRONTEND_URL must be an absolute URL (e.g. https://opencoop.be), got "opencoop.be". ' +
          'WebAuthn cannot determine its relying party without it.',
      );
    });

    it('does not replace an empty FRONTEND_URL with the default', () => {
      setUrl('');
      expect(() => service.relyingParty()).toThrow('got ""');
    });
  });

  describe('aliasEnvironment', () => {
    it.each([
      'https://opencoop.be',
      'https://opencoop.be/',
      'https://opencoop.eu',
      'https://OpenCoop.BE',
    ])('is prod for %s', (url) => {
      setUrl(url);
      expect(service.aliasEnvironment()).toBe('prod');
    });

    it.each(['https://acc.opencoop.be', 'https://acc.opencoop.eu/', 'https://acc.opencoop.be:443'])(
      'is acc for %s',
      (url) => {
        setUrl(url);
        expect(service.aliasEnvironment()).toBe('acc');
      },
    );

    it.each([
      undefined,
      '',
      'http://localhost:3002',
      'https://www.opencoop.be',
      'https://acc-x.opencoop.be',
      'https://staging.opencoop.be',
      'https://acc.opencoop.be.evil.com',
      'https://evilopencoop.be',
      'https://acc.acc.opencoop.be',
      'not a url',
    ])('is null for %p', (url) => {
      setUrl(url);
      expect(service.aliasEnvironment()).toBeNull();
    });
  });

  describe('plain functions for bootstrap code', () => {
    it('take an explicit env', () => {
      expect(frontendUrlFromEnv({})).toBeUndefined();
      expect(frontendUrlFromEnv({ FRONTEND_URL: 'https://x.be/' })).toBe('https://x.be/');
      expect(platformBaseUrlFromEnv({})).toBe('http://localhost:3002');
      expect(platformBaseUrlFromEnv({ FRONTEND_URL: 'https://x.be/' })).toBe('https://x.be/');
      expect(relyingPartyFromEnv({ FRONTEND_URL: 'https://x.be' })).toEqual({
        rpId: 'x.be',
        origin: 'https://x.be',
      });
    });
  });
});
