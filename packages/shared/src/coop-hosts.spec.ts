import { isReservedCoopSlug } from './coop-slug';
import {
  accAliasHostFor,
  ALIAS_ZONES,
  aliasHostFor,
  classifyRequestHost,
  aliasZoneFor,
  cnameTargetFor,
  isPlatformHost,
  normalizeRequestHost,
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

describe('aliasZoneFor', () => {
  it('returns be for a Belgian coop', () => {
    expect(aliasZoneFor('BE')).toBe('be');
    expect(aliasZoneFor(' be ')).toBe('be');
  });

  it('returns be for a missing or invalid country', () => {
    expect(aliasZoneFor(undefined)).toBe('be');
    expect(aliasZoneFor(null)).toBe('be');
    expect(aliasZoneFor('')).toBe('be');
    expect(aliasZoneFor('XX')).toBe('be');
    expect(aliasZoneFor('Belgium')).toBe('be');
    expect(aliasZoneFor('B')).toBe('be');
  });

  it('returns eu for any other valid country', () => {
    expect(aliasZoneFor('NL')).toBe('eu');
    expect(aliasZoneFor('de')).toBe('eu');
    expect(aliasZoneFor(' fr ')).toBe('eu');
  });

  it('agrees with cnameTargetFor', () => {
    for (const country of ['BE', 'NL', null, 'XX', 'de']) {
      expect(cnameTargetFor('x', country)).toBe(aliasHostFor('x', aliasZoneFor(country)));
    }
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

describe('normalizeRequestHost', () => {
  it.each([
    ['leden.bronsgroen.be', 'leden.bronsgroen.be'],
    ['LEDEN.Bronsgroen.BE', 'leden.bronsgroen.be'],
    ['leden.bronsgroen.be.', 'leden.bronsgroen.be'],
    ['leden.bronsgroen.be:443', 'leden.bronsgroen.be'],
    ['Leden.Bronsgroen.be.:8443', 'leden.bronsgroen.be'],
    ['  leden.bronsgroen.be  ', 'leden.bronsgroen.be'],
    ['XN--BCHER-KVA.example.com', 'xn--bcher-kva.example.com'],
    ['localhost:3002', 'localhost'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeRequestHost(input)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    'bücher.example.com', // raw Unicode: browsers send punycode
    'leden.bronsgroen.Ke', // Kelvin sign
    'user@leden.bronsgroen.be',
    'user:pass@leden.bronsgroen.be',
    'le_den.bronsgroen.be',
    'leden..bronsgroen.be',
    '.bronsgroen.be',
    'leden.bronsgroen.be..',
    '-leden.bronsgroen.be',
    'leden-.bronsgroen.be',
    'leden.bronsgroen.be:abc',
    'leden.bronsgroen.be:443:1',
    'leden.bronsgroen.be:123456',
    'leden.bronsgroen.be/path',
    'leden.bronsgroen.be?x=1',
    'leden.bronsgroen.be#x',
    'leden bronsgroen.be',
    'leden\t.bronsgroen.be',
    '127.0.0.1',
    '127.0.0.1:3002',
    '10.1',
    '[::1]',
    '[::1]:3002',
    '::1',
    `${'a'.repeat(64)}.example.com`,
    `${'a.'.repeat(127)}be`,
  ])('rejects %p', (input) => {
    expect(normalizeRequestHost(input as string | null | undefined)).toBeNull();
  });
});

describe('classifyRequestHost', () => {
  it.each(PLATFORM_HOSTS)('%s is platform', (host) => {
    expect(classifyRequestHost(host)).toEqual({ kind: 'platform' });
    expect(classifyRequestHost(`${host.toUpperCase()}.:443`)).toEqual({ kind: 'platform' });
  });

  it.each(['localhost', 'localhost:3002', 'web:3000', '127.0.0.1:3002', '[::1]:3002'])(
    '%s is platform',
    (host) => {
      expect(classifyRequestHost(host)).toEqual({ kind: 'platform' });
    },
  );

  it('treats the configured app hosts as platform', () => {
    expect(classifyRequestHost('staging.example.org', ['STAGING.example.org.'])).toEqual({
      kind: 'platform',
    });
    expect(classifyRequestHost('other.example.org', ['staging.example.org'])).toEqual({
      kind: 'tenant',
      host: 'other.example.org',
    });
  });

  it.each([
    ['leden.bronsgroen.be', 'leden.bronsgroen.be'],
    ['Leden.Bronsgroen.BE.:443', 'leden.bronsgroen.be'],
    ['bronsgroen.opencoop.be', 'bronsgroen.opencoop.be'],
    ['acc-bronsgroen.opencoop.eu', 'acc-bronsgroen.opencoop.eu'],
    ['unknown.opencoop.be', 'unknown.opencoop.be'],
  ])('%s is a tenant candidate', (input, host) => {
    expect(classifyRequestHost(input)).toEqual({ kind: 'tenant', host });
  });

  it.each([null, undefined, '', 'user@leden.bronsgroen.be', 'le_den.bronsgroen.be', 'bücher.be'])(
    '%p is invalid',
    (input) => {
      expect(classifyRequestHost(input as string | null | undefined)).toEqual({
        kind: 'invalid',
      });
    },
  );
});
