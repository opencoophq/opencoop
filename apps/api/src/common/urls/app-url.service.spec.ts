import {
  AppUrlService,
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
    it('ignores the coop and returns the platform base URL', () => {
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

  describe('allowedOrigins', () => {
    it('is the platform URL only', () => {
      setUrl('https://opencoop.be');
      expect(service.allowedOrigins()).toEqual(['https://opencoop.be']);
      setUrl(undefined);
      expect(service.allowedOrigins()).toEqual(['http://localhost:3002']);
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

    it('ignores the host argument in this step', () => {
      setUrl('https://opencoop.be');
      expect(service.relyingParty('leden.example.be').rpId).toBe('opencoop.be');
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
