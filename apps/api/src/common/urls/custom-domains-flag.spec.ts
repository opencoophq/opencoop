import { customDomainsEnabledFromEnv, isUnderPlatformZone } from './custom-domains-flag';

describe('customDomainsEnabledFromEnv', () => {
  it('is on only for the exact value "true"', () => {
    expect(customDomainsEnabledFromEnv({ CUSTOM_DOMAINS_ENABLED: 'true' })).toBe(true);
    for (const value of [undefined, '', 'false', '1', 'TRUE', 'yes', ' true']) {
      expect(customDomainsEnabledFromEnv({ CUSTOM_DOMAINS_ENABLED: value })).toBe(false);
    }
  });
});

describe('isUnderPlatformZone', () => {
  it.each(['opencoop.be', 'opencoop.eu', 'demo.opencoop.be', 'a.b.opencoop.eu'])(
    '%s is under a platform zone',
    (host) => expect(isUnderPlatformZone(host)).toBe(true),
  );

  it.each(['leden.example.be', 'notopencoop.be', 'opencoop.be.evil.com', 'opencoop.com'])(
    '%s is not',
    (host) => expect(isUnderPlatformZone(host)).toBe(false),
  );
});
