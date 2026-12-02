import {
  COOP_SLUG_PATTERN,
  isReservedCoopSlug,
  RESERVED_COOP_SLUG_PREFIXES,
  RESERVED_COOP_SLUGS,
} from './coop-slug';

describe('isReservedCoopSlug', () => {
  it('reserves the planned site pages from the brief', () => {
    for (const slug of [
      'blog',
      'contact',
      'partners',
      'cases',
      'about',
      'over-ons',
      'features',
      'gidsen',
      'nieuwsbrief',
    ]) {
      expect(isReservedCoopSlug(slug)).toBe(true);
    }
  });

  it('reserves the OAuth relay pages (CD-7)', () => {
    expect(isReservedCoopSlug('oauth-callback')).toBe(true);
    expect(isReservedCoopSlug('oauth-confirm')).toBe(true);
  });

  it('ignores case and surrounding spaces', () => {
    expect(isReservedCoopSlug(' Blog ')).toBe(true);
  });

  it('allows ordinary coop slugs', () => {
    expect(isReservedCoopSlug('bronsgroen')).toBe(false);
    expect(isReservedCoopSlug('blog-coop')).toBe(false);
  });

  it('only lists slugs that a coop could otherwise choose', () => {
    for (const slug of RESERVED_COOP_SLUGS) {
      expect(slug).toMatch(COOP_SLUG_PATTERN);
    }
  });
});

describe('isReservedCoopSlug: platform host labels (CD-2)', () => {
  it.each([
    'acc',
    'api',
    'mcp',
    'docs',
    'www',
    'mail',
    'app',
    'custom',
    'customers',
    'nieuws',
    'proxy-fallback',
    'admin',
    'status',
    'staging',
    'test',
    'cdn',
    'static',
    'assets',
    'auth',
    'sso',
    'autodiscover',
    'mta-sts',
    'smtp',
    'webmail',
    'ns1',
    'support',
    'wpad',
    'dev',
    'beta',
    'preview',
    'prod',
    'ftp',
    'pop',
    'pop3',
    'mx',
    'news',
    'newsletter',
    'billing',
    'account',
    'secure',
  ])('reserves %s', (slug) => {
    expect(isReservedCoopSlug(slug)).toBe(true);
  });

  it.each(['acc-foo', 'api-x', 'mcp-acc', 'api-acc', 'ACC-Foo', ' mcp-bar '])(
    'reserves %s by prefix',
    (slug) => {
      expect(isReservedCoopSlug(slug)).toBe(true);
    },
  );

  it.each([
    'accountants',
    'accounting',
    'developers',
    'apiary',
    'mcpherson',
    'acca',
    'wwwonen',
    'my-acc',
    'foo-api-bar',
  ])('allows %s: the prefix needs its dash and must come first', (slug) => {
    expect(isReservedCoopSlug(slug)).toBe(false);
  });

  it('lists prefixes that end in a dash', () => {
    for (const prefix of RESERVED_COOP_SLUG_PREFIXES) {
      expect(prefix).toMatch(/^[a-z0-9]+-$/);
    }
  });
});
