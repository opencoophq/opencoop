import { customDomainProofTxt, lookupCustomDomainProof } from './custom-domain-proof';

const dnsError = (code: string) => Object.assign(new Error(`queryTxt ${code}`), { code });

describe('custom domain DNS proof', () => {
  it('uses the challenge label and its own value prefix', () => {
    expect(customDomainProofTxt('leden.bronsgroen.be', 'abc')).toEqual({
      name: '_opencoop-challenge.leden.bronsgroen.be',
      value: 'opencoop-domain-verification=abc',
    });
  });

  it('is ok only for the exact token, and never for the sender-domain value', async () => {
    const resolve = jest
      .fn()
      .mockResolvedValue([
        ['opencoop-sender-verification=tok'],
        ['opencoop-domain-verif', 'ication=tok'],
      ]);
    await expect(lookupCustomDomainProof('leden.bronsgroen.be', 'tok', resolve)).resolves.toBe(
      'ok',
    );
    expect(resolve).toHaveBeenCalledWith('_opencoop-challenge.leden.bronsgroen.be');

    const senderOnly = jest.fn().mockResolvedValue([['opencoop-sender-verification=tok']]);
    await expect(lookupCustomDomainProof('leden.bronsgroen.be', 'tok', senderOnly)).resolves.toBe(
      'absent',
    );
  });

  it('is absent without a token, without a lookup', async () => {
    const resolve = jest.fn();
    await expect(lookupCustomDomainProof('leden.bronsgroen.be', null, resolve)).resolves.toBe(
      'absent',
    );
    expect(resolve).not.toHaveBeenCalled();
  });

  it('tells a missing record from a DNS failure', async () => {
    const absent = jest.fn().mockRejectedValue(dnsError('ENOTFOUND'));
    await expect(lookupCustomDomainProof('a.example.be', 'tok', absent)).resolves.toBe('absent');
    const failed = jest.fn().mockRejectedValue(dnsError('ETIMEOUT'));
    await expect(lookupCustomDomainProof('a.example.be', 'tok', failed)).resolves.toBe('error');
  });
});
