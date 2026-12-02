import {
  accAliasHostFor,
  ALIAS_ZONES,
  aliasHostFor,
  cnameTargetFor,
  isPlatformHost,
  parseAliasHost,
  PLATFORM_HOSTS,
} from './coop-hosts';

describe('aliasHostFor / accAliasHostFor', () => {
  it('builds the alias on both zones', () => {
    expect(aliasHostFor('bronsgroen', 'be')).toBe('bronsgroen.opencoop.be');
    expect(aliasHostFor('bronsgroen', 'eu')).toBe('bronsgroen.opencoop.eu');
    expect(accAliasHostFor('bronsgroen', 'be')).toBe('acc-bronsgroen.opencoop.be');
    expect(accAliasHostFor('bronsgroen', 'eu')).toBe('acc-bronsgroen.opencoop.eu');
  });

  it('round-trips through parseAliasHost', () => {
    for (const zone of ALIAS_ZONES) {
      expect(parseAliasHost(aliasHostFor('zon-coop', zone))).toEqual({
        slug: 'zon-coop',
        zone,
        acc: false,
      });
      expect(parseAliasHost(accAliasHostFor('zon-coop', zone))).toEqual({
        slug: 'zon-coop',
        zone,
        acc: true,
      });
    }
  });
});

describe('isPlatformHost', () => {
  it.each([
    'opencoop.be',
    'opencoop.eu',
    'www.opencoop.be',
    'www.opencoop.eu',
    'acc.opencoop.be',
    'acc.opencoop.eu',
    'docs.opencoop.be',
    'docs.opencoop.eu',
    'proxy-fallback.opencoop.be',
    'proxy-fallback.opencoop.eu',
    'api.opencoop.be',
    'api-acc.opencoop.be',
    'mcp.opencoop.be',
    'mcp-acc.opencoop.eu',
  ])('%s is a platform host', (host) => {
    expect(isPlatformHost(host)).toBe(true);
  });

  it('ignores case, port and a trailing dot', () => {
    expect(isPlatformHost('ACC.OpenCoop.be:443')).toBe(true);
    expect(isPlatformHost('opencoop.eu.')).toBe(true);
  });

  it('is false for coop aliases and other domains', () => {
    expect(isPlatformHost('bronsgroen.opencoop.be')).toBe(false);
    expect(isPlatformHost('leden.bronsgroen.be')).toBe(false);
    expect(isPlatformHost('opencoop.com')).toBe(false);
  });

  it('only lists hosts on the two zones', () => {
    for (const host of PLATFORM_HOSTS) {
      expect(host).toMatch(/(^|\.)opencoop\.(be|eu)$/);
    }
  });
});

describe('parseAliasHost', () => {
  it('reads a coop alias on either zone', () => {
    expect(parseAliasHost('bronsgroen.opencoop.be')).toEqual({
      slug: 'bronsgroen',
      zone: 'be',
      acc: false,
    });
    expect(parseAliasHost('bronsgroen.opencoop.eu')).toEqual({
      slug: 'bronsgroen',
      zone: 'eu',
      acc: false,
    });
  });

  it('reads the flat acceptance alias', () => {
    expect(parseAliasHost('acc-bronsgroen.opencoop.eu')).toEqual({
      slug: 'bronsgroen',
      zone: 'eu',
      acc: true,
    });
  });

  it('lower-cases and strips the port', () => {
    expect(parseAliasHost('BronsGroen.OPENCOOP.be:3002')).toEqual({
      slug: 'bronsgroen',
      zone: 'be',
      acc: false,
    });
  });

  it.each([
    'opencoop.be',
    'acc.opencoop.be',
    'www.opencoop.eu',
    'docs.opencoop.be',
    'proxy-fallback.opencoop.eu',
    'api-acc.opencoop.be',
    'mcp-acc.opencoop.be',
  ])('rejects the platform host %s', (host) => {
    expect(parseAliasHost(host)).toBeNull();
  });

  it.each([
    'blog.opencoop.be',
    'api-foo.opencoop.be',
    'acc-acc-foo.opencoop.be',
    'acc-api.opencoop.eu',
    'acc-www.opencoop.be',
  ])('rejects the reserved slug in %s', (host) => {
    expect(parseAliasHost(host)).toBeNull();
  });

  it.each([
    'a.b.opencoop.be',
    'acc.bronsgroen.opencoop.be',
    'acc-.opencoop.be',
    'bad--slug.opencoop.be',
    '-x.opencoop.be',
    'bronsgroen.opencoop.com',
    'bronsgroen.opencoop.be.evil.com',
    'leden.bronsgroen.be',
    '',
  ])('rejects %j', (host) => {
    expect(parseAliasHost(host)).toBeNull();
  });
});

describe('cnameTargetFor', () => {
  it('uses opencoop.be for a Belgian coop', () => {
    expect(cnameTargetFor('bronsgroen', 'BE')).toBe('bronsgroen.opencoop.be');
    expect(cnameTargetFor('bronsgroen', ' be ')).toBe('bronsgroen.opencoop.be');
  });

  it('uses opencoop.be when the country is unknown', () => {
    expect(cnameTargetFor('x', undefined)).toBe('x.opencoop.be');
    expect(cnameTargetFor('x', null)).toBe('x.opencoop.be');
    expect(cnameTargetFor('x', '')).toBe('x.opencoop.be');
  });

  it('uses opencoop.eu for any other country', () => {
    expect(cnameTargetFor('zukunftdorf', 'DE')).toBe('zukunftdorf.opencoop.eu');
    expect(cnameTargetFor('x', 'nl')).toBe('x.opencoop.eu');
  });
});
