import { checkCustomDomainShape, validateCustomDomain } from './custom-domain-validation';

describe('checkCustomDomainShape', () => {
  it.each([
    ['leden.bronsgroen.be', 'leden.bronsgroen.be'],
    ['  Leden.Bronsgroen.BE.  ', 'leden.bronsgroen.be'],
    ['a.b.example.com', 'a.b.example.com'],
    ['leden.example.co.uk', 'leden.example.co.uk'],
    ['leden.café.be', 'leden.xn--caf-dma.be'],
  ])('accepts %p as %p', (input, host) => {
    expect(checkCustomDomainShape(input)).toEqual({ ok: true, host });
  });

  it.each([
    ['bronsgroen.be', 'apex_domain'],
    ['example.co.uk', 'apex_domain'],
    ['co.uk', 'public_suffix'],
    ['be', 'invalid'],
    ['github.io', 'public_suffix'],
    ['coop.github.io', 'apex_domain'],
    ['192.168.1.10', 'ip_address'],
    ['::1', 'ip_address'],
    ['[2001:db8::1]', 'ip_address'],
    ['opencoop.be', 'platform_domain'],
    ['bronsgroen.opencoop.be', 'platform_domain'],
    ['a.b.opencoop.be', 'platform_domain'],
    ['OpenCoop.EU', 'platform_domain'],
    ['x.opencoop.eu', 'platform_domain'],
    ['https://leden.bronsgroen.be', 'invalid'],
    ['leden.bronsgroen.be/path', 'invalid'],
    ['leden.bronsgroen.be:443', 'invalid'],
    ['user@leden.bronsgroen.be', 'invalid'],
    ['leden_bronsgroen.be', 'invalid'],
    ['leden.bronsgroen.zzzunknowntld', 'invalid'],
    ['a.localhost', 'invalid'],
    ['', 'invalid'],
    ['   ', 'invalid'],
  ])('rejects %p as %p', (input, reason) => {
    expect(checkCustomDomainShape(input)).toEqual({ ok: false, reason });
  });

  it.each([null, undefined, 42 as unknown as string])('rejects %p as invalid', (input) => {
    expect(checkCustomDomainShape(input)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a label longer than DNS allows', () => {
    const tooLong = `${'a'.repeat(64)}.bronsgroen.be`;
    expect(checkCustomDomainShape(tooLong)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a full name longer than 253 characters', () => {
    const label = 'a'.repeat(60);
    const host = `${label}.${label}.${label}.${label}.bronsgroen.be`;
    expect(host.length).toBeGreaterThan(253);
    expect(checkCustomDomainShape(host)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('accepts a full name of exactly 253 characters', () => {
    const tail = '.bronsgroen.be';
    const labels = 'a'.repeat(63) + '.' + 'b'.repeat(63) + '.' + 'c'.repeat(63) + '.';
    const host = labels + 'd'.repeat(253 - labels.length - tail.length) + tail;
    expect(host.length).toBe(253);
    expect(checkCustomDomainShape(host)).toEqual({ ok: true, host });
  });
});

describe('validateCustomDomain', () => {
  function db(owner: { id: string } | null) {
    return { coop: { findUnique: jest.fn().mockResolvedValue(owner) } };
  }

  it('accepts a free host and looks it up in its stored form', async () => {
    const prisma = db(null);
    await expect(
      validateCustomDomain(prisma as any, 'coop-1', 'Leden.Bronsgroen.be'),
    ).resolves.toEqual({ ok: true, host: 'leden.bronsgroen.be' });
    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { customDomain: 'leden.bronsgroen.be' },
      select: { id: true },
    });
  });

  it('accepts the host this coop already holds', async () => {
    await expect(
      validateCustomDomain(db({ id: 'coop-1' }) as any, 'coop-1', 'leden.bronsgroen.be'),
    ).resolves.toEqual({ ok: true, host: 'leden.bronsgroen.be' });
  });

  it('rejects a host another coop has claimed', async () => {
    await expect(
      validateCustomDomain(db({ id: 'coop-2' }) as any, 'coop-1', 'leden.bronsgroen.be'),
    ).resolves.toEqual({ ok: false, reason: 'taken' });
  });

  it('rejects a bad shape without a database read', async () => {
    const prisma = db(null);
    await expect(validateCustomDomain(prisma as any, 'coop-1', 'opencoop.be')).resolves.toEqual({
      ok: false,
      reason: 'platform_domain',
    });
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
  });
});
