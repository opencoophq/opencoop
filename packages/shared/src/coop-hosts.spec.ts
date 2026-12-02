import { isReservedCoopSlug } from './coop-slug';
import {
  accAliasHostFor,
  ALIAS_ZONES,
  aliasHostFor,
  cnameTargetFor,
  isPlatformHost,
  parseAliasHost,
  PLATFORM_HOST_LABELS,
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

  it('is false for a non-ASCII look-alike', () => {
    expect(isPlatformHost('\u212Aacc.opencoop.be')).toBe(false);
    expect(isPlatformHost('www.opencoop.b\u0117')).toBe(false);
  });

  it('is false for coop aliases and other domains', () => {
    expect(isPlatformHost('bronsgroen.opencoop.be')).toBe(false);
    expect(isPlatformHost('leden.bronsgroen.be')).toBe(false);
    expect(isPlatformHost('opencoop.com')).toBe(false);
  });

  it('reserves every platform host label as a coop slug', () => {
    for (const label of PLATFORM_HOST_LABELS) {
      expect(isReservedCoopSlug(label)).toBe(true);
    }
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

  it('does not apply the reserved slug list: existing coops keep their alias', () => {
    expect(parseAliasHost('demo.opencoop.be')).toEqual({ slug: 'demo', zone: 'be', acc: false });
    expect(parseAliasHost('acc-demo.opencoop.eu')).toEqual({ slug: 'demo', zone: 'eu', acc: true });
  });

  it('accepts a trailing dot together with a port', () => {
    expect(parseAliasHost('bronsgroen.opencoop.eu.:443')).toEqual({
      slug: 'bronsgroen',
      zone: 'eu',
      acc: false,
    });
  });

  it('accepts a trailing dot', () => {
    expect(parseAliasHost('bronsgroen.opencoop.be.')).toEqual({
      slug: 'bronsgroen',
      zone: 'be',
      acc: false,
    });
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
    '[::1]:3000',
    '[::1]',
    '::1',
    'bronsgroen.opencoop.be..',
    'mar\u212Aet.opencoop.be',
    'bronsgroen.opencoop.b\u0117',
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

  it('uses opencoop.be for an invalid country, never guessing from free text', () => {
    expect(cnameTargetFor('x', 'XX')).toBe('x.opencoop.be');
    expect(cnameTargetFor('x', 'Belgium')).toBe('x.opencoop.be');
    expect(cnameTargetFor('x', 'Nederland')).toBe('x.opencoop.be');
    expect(cnameTargetFor('x', 'B')).toBe('x.opencoop.be');
  });

  it('uses opencoop.eu for any other country', () => {
    expect(cnameTargetFor('zukunftdorf', 'DE')).toBe('zukunftdorf.opencoop.eu');
    expect(cnameTargetFor('x', 'nl')).toBe('x.opencoop.eu');
    expect(cnameTargetFor('x', 'NL')).toBe('x.opencoop.eu');
  });
});
