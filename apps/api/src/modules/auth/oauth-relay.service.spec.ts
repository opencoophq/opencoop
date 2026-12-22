import { OAuthRelayError, OAuthRelayService } from './oauth-relay.service';

/** prefillUrl only builds a string; it touches none of the injected services. */
const service = new OAuthRelayService({} as never, {} as never, {} as never, {} as never);
const HOST = 'leden.bronsgroen.be';
const target = { host: HOST };
const params = { prefill: '1', email: 'j@x.com' };

describe('OAuthRelayService.prefillUrl', () => {
  it('appends the params to a path without a query', () => {
    expect(service.prefillUrl(target, '/nl/bronsgroen/default/register', params)).toBe(
      `https://${HOST}/nl/bronsgroen/default/register?prefill=1&email=j%40x.com`,
    );
  });

  it('keeps an existing query and uses exactly one "?"', () => {
    const url = service.prefillUrl(target, '/nl/x/register?ref=abc', params);
    expect(url).toBe(`https://${HOST}/nl/x/register?ref=abc&prefill=1&email=j%40x.com`);
    expect(url.split('?')).toHaveLength(2);
  });

  it('puts the params before the hash and keeps the hash', () => {
    expect(service.prefillUrl(target, '/nl/x/register#step2', params)).toBe(
      `https://${HOST}/nl/x/register?prefill=1&email=j%40x.com#step2`,
    );
  });

  it('handles a query and a hash together', () => {
    const url = service.prefillUrl(target, '/nl/x/register?ref=abc#step2', params);
    expect(url).toBe(`https://${HOST}/nl/x/register?ref=abc&prefill=1&email=j%40x.com#step2`);
    const parsed = new URL(url);
    expect(parsed.searchParams.get('ref')).toBe('abc');
    expect(parsed.searchParams.get('email')).toBe('j@x.com');
    expect(parsed.hash).toBe('#step2');
  });

  it('replaces an email already in the path instead of adding a second one', () => {
    const url = service.prefillUrl(target, '/nl/x/register?email=evil%40y.com&ref=abc', params);
    const parsed = new URL(url);
    expect(parsed.searchParams.getAll('email')).toEqual(['j@x.com']);
    expect(parsed.searchParams.get('ref')).toBe('abc');
  });

  it('encodes special characters in names, and they decode back unchanged', () => {
    const url = service.prefillUrl(target, '/nl/x/register?ref=a#b', {
      ...params,
      firstName: "O'Brien & Zoë",
      lastName: 'van der Berg=#?',
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get('firstName')).toBe("O'Brien & Zoë");
    expect(parsed.searchParams.get('lastName')).toBe('van der Berg=#?');
    expect(parsed.searchParams.get('ref')).toBe('a');
    expect(parsed.hash).toBe('#b');
    expect(url).not.toContain('Zoë');
    expect(url).not.toContain(' & ');
  });

  it('always stays on the target host over https', () => {
    for (const path of ['/register', '/nl/x/register?ref=abc#step2', '/a/../b?c=d']) {
      const parsed = new URL(service.prefillUrl(target, path, params));
      expect(parsed.protocol).toBe('https:');
      expect(parsed.host).toBe(HOST);
    }
  });

  it.each([
    ['protocol-relative', '//evil.example/register'],
    ['absolute URL', 'https://evil.example/register'],
  ])('refuses a path that would leave the host: %s', (_label, path) => {
    expect(() => service.prefillUrl(target, path, params)).toThrow(OAuthRelayError);
  });
});
