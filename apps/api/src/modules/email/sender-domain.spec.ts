import {
  DEFAULT_PLATFORM_FROM,
  DEFAULT_PLATFORM_REPLY_TO,
  isAuthCriticalTemplate,
  normalizeDomain,
  normalizeEmail,
  platformFrom,
  platformFromAddress,
  platformReplyTo,
  resolvePlatformEnvelopes,
  type CoopSenderFields,
} from './sender-domain';

const coop = (overrides: Partial<CoopSenderFields> = {}): CoopSenderFields => ({
  name: 'Bronsgroen CV',
  coopEmail: 'info@bronsgroen.be',
  senderDomain: 'bronsgroen.be',
  senderFromAddress: 'noreply@bronsgroen.be',
  senderFromName: 'Bronsgroen',
  senderDomainStatus: 'verified',
  senderDomainProofAt: new Date('2026-11-10T10:00:00Z'),
  ...overrides,
});

describe('sender domain envelopes', () => {
  const platformFrom = 'OpenCoop <noreply@opencoop.be>';

  it('uses the coop address only when the domain is verified and the mailbox matches', () => {
    const envelopes = resolvePlatformEnvelopes({ platformFrom, coop: coop() });

    expect(envelopes.custom).toBe(true);
    expect(envelopes.selected).toEqual({
      from: 'Bronsgroen <noreply@bronsgroen.be>',
      fromAddress: 'noreply@bronsgroen.be',
      replyTo: 'info@bronsgroen.be',
    });
    expect(envelopes.platform).toEqual({
      from: 'Bronsgroen <noreply@opencoop.be>',
      fromAddress: 'noreply@opencoop.be',
      replyTo: 'info@bronsgroen.be',
    });
  });

  it.each(['pending', 'failed', null, ''])(
    'falls back to the platform address when status is %s',
    (status) => {
      const envelopes = resolvePlatformEnvelopes({
        platformFrom,
        senderName: 'Ignored when a from-name is stored',
        coop: coop({ senderDomainStatus: status }),
      });

      expect(envelopes.custom).toBe(false);
      expect(envelopes.selected.fromAddress).toBe('noreply@opencoop.be');
      expect(envelopes.selected.from).toBe('Bronsgroen <noreply@opencoop.be>');
    },
  );

  it('accepts a verified status with different casing', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      coop: coop({ senderDomainStatus: 'Verified' }),
    });
    expect(envelopes.custom).toBe(true);
  });

  it('does not use a verified row that has no DNS proof of control', () => {
    for (const senderDomainProofAt of [null, undefined]) {
      const envelopes = resolvePlatformEnvelopes({
        platformFrom,
        coop: coop({ senderDomainProofAt }),
      });
      expect(envelopes.custom).toBe(false);
      expect(envelopes.selected.fromAddress).toBe('noreply@opencoop.be');
    }
  });

  it('does not use a verified from-address on a different domain', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      coop: coop({ senderFromAddress: 'noreply@other.be' }),
    });
    expect(envelopes.custom).toBe(false);
    expect(envelopes.selected.fromAddress).toBe('noreply@opencoop.be');
  });

  it('keeps the caller display name when the coop has no sender name', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      senderName: 'Zonnecoöperatie',
      coop: coop({ senderFromName: null, senderDomainStatus: 'pending' }),
    });
    expect(envelopes.selected.from).toBe('Zonnecoöperatie <noreply@opencoop.be>');
  });

  it('strips header injection from the display name', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      coop: coop({ senderFromName: 'Bronsgroen\r\nBcc: evil@example.com' }),
    });
    expect(envelopes.selected.from).toBe(
      '"Bronsgroen Bcc: evil@example.com" <noreply@bronsgroen.be>',
    );
    expect(envelopes.selected.from).not.toMatch(/[\r\n]/);
  });

  it('omits Reply-To when it is the same mailbox as From', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      coop: coop({ coopEmail: 'noreply@bronsgroen.be' }),
    });
    expect(envelopes.selected.replyTo).toBeUndefined();
    expect(envelopes.platform.replyTo).toBe('noreply@bronsgroen.be');
  });

  it('does not send as the platform domain even if a row says it is verified', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom,
      coop: coop({
        senderDomain: 'opencoop.be',
        senderFromAddress: 'noreply@opencoop.be',
        senderDomainStatus: 'verified',
      }),
    });
    expect(envelopes.custom).toBe(false);
  });

  it('treats login codes, resets and verification as auth-critical', () => {
    expect(isAuthCriticalTemplate('magic-link')).toBe(true);
    expect(isAuthCriticalTemplate('password-reset')).toBe(true);
    expect(isAuthCriticalTemplate('email-verification')).toBe(true);
    expect(isAuthCriticalTemplate('admin-invitation')).toBe(false);
    expect(isAuthCriticalTemplate(undefined)).toBe(false);
  });
});

describe('sender domain validation', () => {
  it('normalizes a hostname and rejects urls, the platform domain and local names', () => {
    expect(normalizeDomain(' Bronsgroen.BE. ')).toBe('bronsgroen.be');
    expect(normalizeDomain('https://bronsgroen.be')).toBeNull();
    expect(normalizeDomain('opencoop.be')).toBeNull();
    expect(normalizeDomain('mail.opencoop.be')).toBeNull();
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('not a domain')).toBeNull();
  });

  it('normalizes an email and rejects a display-name form', () => {
    expect(normalizeEmail(' NoReply@Bronsgroen.be ')).toBe('noreply@bronsgroen.be');
    expect(normalizeEmail('Bronsgroen <noreply@bronsgroen.be>')).toBeNull();
  });
});

describe('platform sender defaults (AP-01)', () => {
  it('sends platform mail as OpenCoop from the mail. subdomain, replies to support', () => {
    expect(DEFAULT_PLATFORM_FROM).toBe('OpenCoop <noreply@mail.opencoop.be>');
    expect(DEFAULT_PLATFORM_REPLY_TO).toBe('support@opencoop.be');
    expect(platformFrom({})).toBe('OpenCoop <noreply@mail.opencoop.be>');
    expect(platformFromAddress({})).toBe('noreply@mail.opencoop.be');
    expect(platformReplyTo({})).toBe('support@opencoop.be');
  });

  it('treats a blank SMTP_FROM or SMTP_REPLY_TO as unset', () => {
    expect(platformFrom({ SMTP_FROM: '  ' })).toBe(DEFAULT_PLATFORM_FROM);
    expect(platformReplyTo({ SMTP_REPLY_TO: '' })).toBe('support@opencoop.be');
  });

  it('lets SMTP_FROM and SMTP_REPLY_TO override the defaults', () => {
    const env = {
      SMTP_FROM: 'Acc OpenCoop <noreply@mail.acc.example>',
      SMTP_REPLY_TO: 'Ops@Example.be',
    };
    expect(platformFrom(env)).toBe('Acc OpenCoop <noreply@mail.acc.example>');
    expect(platformFromAddress(env)).toBe('noreply@mail.acc.example');
    expect(platformFromAddress({ SMTP_FROM: 'bare@mail.acc.example' })).toBe(
      'bare@mail.acc.example',
    );
    expect(platformReplyTo(env)).toBe('ops@example.be');
  });

  it('keeps the default address when SMTP_FROM has no valid mailbox', () => {
    expect(platformFromAddress({ SMTP_FROM: 'OpenCoop' })).toBe('noreply@mail.opencoop.be');
  });

  it('keeps the default Reply-To when SMTP_REPLY_TO is not an address', () => {
    expect(platformReplyTo({ SMTP_REPLY_TO: 'not an address' })).toBe('support@opencoop.be');
  });

  it('defaults to the new platform From when none is passed', () => {
    const envelopes = resolvePlatformEnvelopes({ platformFrom: '', coop: null });
    expect(envelopes.selected).toEqual({
      from: 'OpenCoop <noreply@mail.opencoop.be>',
      fromAddress: 'noreply@mail.opencoop.be',
    });
  });

  it('sets the platform Reply-To on mail sent as OpenCoop itself', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom: DEFAULT_PLATFORM_FROM,
      platformReplyTo: DEFAULT_PLATFORM_REPLY_TO,
      coop: null,
    });
    expect(envelopes.custom).toBe(false);
    expect(envelopes.selected).toEqual({
      from: 'OpenCoop <noreply@mail.opencoop.be>',
      fromAddress: 'noreply@mail.opencoop.be',
      replyTo: 'support@opencoop.be',
    });
  });

  it('keeps the coop name and coop Reply-To on the new platform address', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom: DEFAULT_PLATFORM_FROM,
      platformReplyTo: DEFAULT_PLATFORM_REPLY_TO,
      coop: coop({ senderDomainStatus: 'pending' }),
    });
    expect(envelopes.selected).toEqual({
      from: 'Bronsgroen <noreply@mail.opencoop.be>',
      fromAddress: 'noreply@mail.opencoop.be',
      replyTo: 'info@bronsgroen.be',
    });
  });

  it('does not route a coop member reply to the platform mailbox', () => {
    const withoutCoopEmail = resolvePlatformEnvelopes({
      platformFrom: DEFAULT_PLATFORM_FROM,
      platformReplyTo: DEFAULT_PLATFORM_REPLY_TO,
      coop: coop({ coopEmail: null, senderDomainStatus: 'pending' }),
    });
    expect(withoutCoopEmail.selected.from).toBe('Bronsgroen <noreply@mail.opencoop.be>');
    expect(withoutCoopEmail.selected.replyTo).toBeUndefined();

    const namedOnly = resolvePlatformEnvelopes({
      platformFrom: DEFAULT_PLATFORM_FROM,
      platformReplyTo: DEFAULT_PLATFORM_REPLY_TO,
      senderName: 'Zonnecoöperatie',
      coop: null,
    });
    expect(namedOnly.selected.from).toBe('Zonnecoöperatie <noreply@mail.opencoop.be>');
    expect(namedOnly.selected.replyTo).toBeUndefined();
  });

  it('keeps a verified coop sender domain unchanged', () => {
    const envelopes = resolvePlatformEnvelopes({
      platformFrom: DEFAULT_PLATFORM_FROM,
      platformReplyTo: DEFAULT_PLATFORM_REPLY_TO,
      coop: coop(),
    });
    expect(envelopes.custom).toBe(true);
    expect(envelopes.selected).toEqual({
      from: 'Bronsgroen <noreply@bronsgroen.be>',
      fromAddress: 'noreply@bronsgroen.be',
      replyTo: 'info@bronsgroen.be',
    });
    expect(envelopes.platform.fromAddress).toBe('noreply@mail.opencoop.be');
  });
});
