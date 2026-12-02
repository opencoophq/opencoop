import { readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { EmailProcessor } from './email.processor';
import { EPC_QR_CID } from './epc-qr-attachment';

/**
 * Byte-exact render snapshots for EVERY transactional email template in ALL 4
 * supported languages (nl/en/fr/de). This is the safety net for the
 * locale-JSON refactor: the rendered HTML must remain byte-identical before and
 * after copy is moved out of TypeScript. Do NOT run with --updateSnapshot to
 * paper over diffs — a changed snapshot means the migration changed an email.
 */
describe('EmailProcessor render snapshots (byte-exact baseline)', () => {
  const meetingDate = '2026-05-09T08:00:00.000Z';
  const coopName = 'Coöp & Co';
  const languages = ['nl', 'en', 'fr', 'de'] as const;
  const originalMeetingTimeZone = process.env.MEETING_TIME_ZONE;

  beforeEach(() => {
    process.env.MEETING_TIME_ZONE = 'Europe/Brussels';
  });

  afterAll(() => {
    if (originalMeetingTimeZone === undefined) {
      delete process.env.MEETING_TIME_ZONE;
    } else {
      process.env.MEETING_TIME_ZONE = originalMeetingTimeZone;
    }
  });

  function createProcessor() {
    return new EmailProcessor({} as any);
  }

  // Per-template representative sample data (excluding `language`, which is
  // injected per-case below). Construct data that exercises each field the
  // template reads, including the conditional branches.
  const sampleData: Record<string, Record<string, unknown>> = {
    'share-purchase': {
      shareholderName: 'Jan Peeters',
      shareClassName: 'Aandeel A',
      quantity: 3,
      totalAmount: 75,
      bankIban: 'BE68 5390 0754 7034',
      ogmCode: '+++123/4567/89012+++',
    },
    'payment-confirmed': {
      shareholderName: 'Jan Peeters',
      amount: 75,
      dashboardUrl: 'https://opencoop.test/dashboard',
    },
    'charge-card-coop-notice': {
      kind: 'requested',
      shareholderName: 'Jan Peeters',
      label: 'Auto <Anna>',
      ogmCode: '+++090/9337/55493+++',
      amount: 6,
      isReplacement: true,
    },
    'charge-card-issued': {
      shareholderName: 'Jan Peeters',
      label: 'Auto <Anna>',
      cardNumber: 'NL-ABC-123',
      dashboardUrl: 'https://opencoop.test/dashboard/charge-cards',
    },
    'minor-turned-adult': {
      firstName: 'Lotte',
      loginUrl: 'https://opencoop.test/login',
    },
    'parent-minor-turned-adult': {
      minorFirstName: 'Lotte',
      minorLastName: 'Janssens',
    },
    'minor-upgrade-notification': {
      minorFirstName: 'Lotte',
      minorLastName: 'Janssens',
      upgradeUrl: 'https://opencoop.test/upgrade?token=abc123',
    },
    'emancipation-household': {
      shareholderFirstName: 'Lotte',
      shareholderLastName: 'Janssens',
      claimUrl: 'https://opencoop.test/emancipate/abc123',
    },
    'ponto-expiry-warning': {
      coopName: 'Coöp & Co',
      daysRemaining: 5,
      bankName: 'Belfius',
      iban: 'BE68 5390 0754 7034',
    },
    'minor-upgrade-reminder': {
      minorFirstName: 'Lotte',
      minorLastName: 'Janssens',
      daysRemaining: 30,
      upgradeUrl: 'https://opencoop.test/upgrade?token=abc123',
    },
    'set-minor-email-reminder': {
      minorFirstName: 'Lotte',
      minorLastName: 'Janssens',
      yearsUntil18: 4,
      dashboardUrl: 'https://opencoop.test/dashboard',
    },
    'gift-certificate': {
      buyerName: 'Marie Dubois',
      shareClassName: 'Aandeel A',
      quantity: 2,
      totalValue: 50,
      giftCode: 'GIFT-1234',
    },
    'message-notification': {
      shareholderName: 'Jan Peeters',
      messageSubject: 'Belangrijk nieuws',
      messageBody: '<p>Dit is een voorbeeld van een bericht.</p>',
      hasAttachments: false,
      inboxUrl: 'https://opencoop.test/inbox/1',
    },
    'admin-message-notification': {
      adminName: 'Beheerder',
      messageSubject: 'Belangrijk nieuws',
      messagePreview: 'Dit is een voorbeeld van een bericht.',
    },
    'admin-event-notification': {
      adminName: 'Beheerder',
      coopName: 'Coöp & Co',
      event: 'share_purchase',
      data: {
        shareholderName: 'Jan Peeters',
        shareClassName: 'Aandeel A',
        quantity: 3,
        totalAmount: 75,
        paymentAmount: 75,
      },
    },
    'admin-digest': {
      adminName: 'Beheerder',
      coopName: 'Coöp & Co',
      frequency: 'WEEKLY',
      events: [
        {
          event: 'new_shareholder',
          data: { shareholderName: 'Jan Peeters' },
        },
        {
          event: 'share_purchase',
          data: {
            shareholderName: 'Marie Dubois',
            shareClassName: 'Aandeel A',
            quantity: 2,
            totalAmount: 50,
          },
        },
        {
          event: 'payment_received',
          data: { shareholderName: 'Marie Dubois', paymentAmount: 50 },
        },
      ],
    },
    'meeting-convocation': {
      shareholderName: 'Jan Peeters',
      meetingTitle: 'Algemene Vergadering 2026',
      meetingDate,
      meetingLocation: 'Theresiastraat 29, 3500 Hasselt',
      agendaItems: [
        { order: 2, title: 'Tweede punt', description: 'Beschrijving twee' },
        { order: 1, title: 'Eerste punt', description: 'Beschrijving een' },
      ],
      rsvpUrl: 'https://opencoop.test/meetings/rsvp/token?a=1&b=2',
      coopName: 'Coöp & Co',
      coopLogoUrl: 'https://opencoop.test/logo.png',
      coopPrimaryColor: '#0E7C66',
    },
    'meeting-rsvp-confirmation': {
      shareholderName: 'Jan Peeters',
      meetingTitle: 'Algemene Vergadering 2026',
      meetingDate,
      meetingLocation: 'Theresiastraat 29, 3500 Hasselt',
      rsvpStatus: 'PROXY',
      delegateName: 'Marie Dubois',
      rsvpUrl: 'https://opencoop.test/meetings/rsvp/token',
      coopName: 'Coöp & Co',
      coopLogoUrl: 'https://opencoop.test/logo.png',
      coopPrimaryColor: '#0E7C66',
    },
    'meeting-reminder': {
      shareholderName: 'Jan Peeters',
      meetingTitle: 'Algemene Vergadering 2026',
      meetingDate,
      daysUntil: 3,
      rsvpUrl: 'https://opencoop.test/meetings/rsvp/token',
    },
    'referral-success': {
      referrerName: 'Jan Peeters',
      referredName: 'Marie Dubois',
      dashboardUrl: 'https://opencoop.test/dashboard',
    },
    'volunteer-confirm': {
      volunteerName: 'Jan Peeters',
      confirmUrl: 'https://opencoop.test/nl/vrijwilligers/bevestig/token',
    },
    'volunteer-welcome': {
      volunteerName: 'Jan Peeters',
      withdrawUrl: 'https://opencoop.test/nl/vrijwilligers/afmelden/token',
    },
    'volunteer-message': {
      volunteerName: 'Jan Peeters',
      messageSubject: 'Flyers in Genk',
      messageBody: '<p>Kan je helpen op zaterdag?</p>',
      withdrawUrl: 'https://opencoop.test/nl/vrijwilligers/afmelden/token',
    },
    'trial-reminder': {
      kind: 'DAYS_7',
      billingUrl: 'https://opencoop.test/nl/dashboard/admin/billing',
      trialEndsAt: '2026-12-09T08:00:00.000Z',
    },
    'payment-action-required': {
      actionUrl: 'https://invoice.stripe.test/i/acct_1?s=ap&locale=nl',
    },
    'agenda-documents': {
      introHtml: '<p>Beste aandeelhouder, hier zijn de documenten.</p>',
      documents: [
        { fileName: 'Jaarverslag.pdf', downloadUrl: 'https://opencoop.test/doc/1' },
        { fileName: 'Balans.xlsx', downloadUrl: 'https://opencoop.test/doc/2' },
      ],
      meetingTitle: 'Algemene Vergadering 2026',
      meetingScheduledAt: '9 mei 2026 om 10:00',
      rsvpUrl: 'https://opencoop.test/meetings/rsvp/token',
      pixelUrl: 'https://opencoop.test/pixel.gif',
    },
  };

  const templateKeys = Object.keys(sampleData);

  // Cover the meeting-convocation custom-body branch separately — it has a
  // distinct code path that performs placeholder substitution.
  const extraCases: Array<{ name: string; key: string; data: Record<string, unknown> }> = [
    {
      name: 'meeting-convocation (custom body)',
      key: 'meeting-convocation',
      data: {
        shareholderName: 'Jan Peeters',
        meetingTitle: 'Algemene Vergadering 2026',
        meetingDate,
        meetingLocation: 'Theresiastraat 29, 3500 Hasselt',
        agendaItems: [{ order: 1, title: 'Eerste punt', description: 'Beschrijving een' }],
        rsvpUrl: 'https://opencoop.test/meetings/rsvp/token',
        customBody:
          '<p>Beste {{shareholderName}}, kom naar {{meetingTitle}} op {{meetingDate}} te {{meetingLocation}}.</p>{{agendaList}}<p>Groeten van {{coopName}}.</p>',
        coopName: 'Coöp & Co',
      },
    },
    {
      name: 'meeting-rsvp-confirmation (absent)',
      key: 'meeting-rsvp-confirmation',
      data: {
        shareholderName: 'Jan Peeters',
        meetingTitle: 'Algemene Vergadering 2026',
        meetingDate,
        meetingLocation: 'Theresiastraat 29, 3500 Hasselt',
        rsvpStatus: 'ABSENT',
        rsvpUrl: 'https://opencoop.test/meetings/rsvp/token',
        coopName: 'Coöp & Co',
      },
    },
    {
      name: 'meeting-rsvp-confirmation (attending, no location/logo)',
      key: 'meeting-rsvp-confirmation',
      data: {
        shareholderName: 'Jan Peeters',
        meetingTitle: 'Algemene Vergadering 2026',
        meetingDate,
        rsvpStatus: 'ATTENDING',
        coopName: 'Coöp & Co',
      },
    },
    {
      name: 'trial-reminder (1 day left)',
      key: 'trial-reminder',
      data: {
        kind: 'DAYS_1',
        billingUrl: 'https://opencoop.test/nl/dashboard/admin/billing',
        trialEndsAt: '2026-12-09T08:00:00.000Z',
      },
    },
    {
      name: 'trial-reminder (trial ended)',
      key: 'trial-reminder',
      data: {
        kind: 'ENDED',
        billingUrl: 'https://opencoop.test/nl/dashboard/admin/billing',
        trialEndsAt: '2026-12-09T08:00:00.000Z',
      },
    },
    {
      name: 'charge-card-coop-notice (re-enable)',
      key: 'charge-card-coop-notice',
      data: {
        kind: 'reenable',
        shareholderName: 'Jan Peeters',
        label: null,
        ogmCode: '+++090/9337/55493+++',
        amount: 6,
        isReplacement: false,
      },
    },
  ];

  describe.each(templateKeys)('template "%s"', (key) => {
    it.each(languages)('renders in %s', (lang) => {
      const processor = createProcessor();
      const data = { ...sampleData[key], language: lang };
      const html = processor.renderTemplate(key, data, coopName);
      expect(typeof html).toBe('string');
      expect(html.length).toBeGreaterThan(0);
      expect(html).toMatchSnapshot();
    });
  });

  describe('additional branch cases', () => {
    extraCases.forEach((c) => {
      it.each(languages)(`${c.name} in %s`, (lang) => {
        const processor = createProcessor();
        const data = { ...c.data, language: lang };
        const html = processor.renderTemplate(c.key, data, coopName);
        expect(typeof html).toBe('string');
        expect(html.length).toBeGreaterThan(0);
        expect(html).toMatchSnapshot();
      });
    });
  });

  describe('share-purchase EPC-QR inline image', () => {
    it.each(languages)('renders the QR above the payment details in %s', (lang) => {
      const data = { ...sampleData['share-purchase'], language: lang };
      const html = createProcessor().renderTemplate('share-purchase', data, coopName, {
        epcQrCid: EPC_QR_CID,
      });

      const img = html.indexOf('<img src="cid:epc-qr@opencoop"');
      expect(img).toBeGreaterThan(-1);
      expect(html).toMatch(/<img src="cid:epc-qr@opencoop" alt="[^"]+" width="200" height="200"/);
      // The QR sits under the payment heading and above the text details.
      expect(img).toBeGreaterThan(html.indexOf('<h2>', html.indexOf('</ul>')));
      expect(img).toBeLessThan(html.indexOf('BE68 5390 0754 7034'));
      expect(img).toBeLessThan(html.indexOf('+++123/4567/89012+++'));
      expect(html).toMatchSnapshot();
    });

    it('renders no img without the QR cid, even with an IBAN', () => {
      const html = createProcessor().renderTemplate(
        'share-purchase',
        { ...sampleData['share-purchase'], language: 'nl' },
        coopName,
      );
      expect(html).not.toContain('<img');
      expect(html).not.toContain('cid:');
    });

    it('renders no img without an IBAN or OGM, even with the QR cid', () => {
      const html = createProcessor().renderTemplate(
        'share-purchase',
        {
          ...sampleData['share-purchase'],
          bankIban: undefined,
          ogmCode: undefined,
          language: 'nl',
        },
        coopName,
        { epcQrCid: EPC_QR_CID },
      );
      expect(html).not.toContain('<img');
    });
  });

  it('renders message-notification with the full body', () => {
    const processor = createProcessor();
    const data = {
      coopName: 'Bronsgroen',
      shareholderName: 'Christiane',
      messageSubject: 'Uw aandelen',
      messageBody: '<h2>Wat er is beslist</h2><p>Een <strong>vet</strong> woord.</p>',
      hasAttachments: true,
      inboxUrl: 'https://opencoop.be/nl/dashboard/inbox/c1',
      language: 'nl',
    };
    const html = processor.renderTemplate('message-notification', data, 'Bronsgroen');

    expect(html).toMatchSnapshot();
    expect(html).toContain('<h2>Wat er is beslist</h2><p>Een <strong>vet</strong> woord.</p>');
    expect(html).toContain('Beste Christiane,');
    expect(html).toContain('Dit bericht bevat bijlagen.');
    expect(html).not.toContain('&lt;h2&gt;');
  });

  it('renders the emancipation claim link and escapes the names', () => {
    const html = createProcessor().renderTemplate(
      'emancipation-household',
      {
        shareholderFirstName: '<b>Lotte</b>',
        shareholderLastName: 'Janssens',
        claimUrl: 'https://opencoop.test/emancipate/abc123',
      },
      coopName,
    );
    expect(html).toContain('href="https://opencoop.test/emancipate/abc123"');
    expect(html).toContain('&lt;b&gt;Lotte&lt;/b&gt;');
    expect(html).not.toContain('<b>Lotte</b>');
  });

  it('renders the ponto expiry warning with escaped values and missing bank data', () => {
    const html = createProcessor().renderTemplate(
      'ponto-expiry-warning',
      { coopName: 'Coöp <&> Co', daysRemaining: 3, bankName: null, iban: undefined },
      coopName,
    );
    expect(html).toContain('Coöp &lt;&amp;&gt; Co');
    expect(html).toContain('expires in 3 days');
    expect(html).not.toContain('null');
    expect(html).not.toContain('undefined');
  });

  it('escapes the coop name in the trial reminder and shows the Belgian date', () => {
    const html = createProcessor().renderTemplate(
      'trial-reminder',
      { ...sampleData['trial-reminder'], language: 'en' },
      'Zon <b>& Co',
    );
    expect(html).toContain('Zon &lt;b&gt;&amp; Co');
    expect(html).not.toContain('<b>');
    expect(html).toContain('December 9, 2026');
    expect(html).toContain('href="https://opencoop.test/nl/dashboard/admin/billing"');
  });

  it('escapes the card label in the charge-card coop notice', () => {
    const html = createProcessor().renderTemplate(
      'charge-card-coop-notice',
      { ...sampleData['charge-card-coop-notice'], language: 'nl' },
      coopName,
    );
    expect(html).toContain('Auto &lt;Anna&gt;');
    expect(html).toContain('€6.00 (vervanging van een verloren pas)');
  });
});

/**
 * Every templateKey that can reach the email queue must have a template.
 * Keys are collected by scanning apps/api/src (non-spec files) for
 * `templateKey: '<key>'` literals, including union types. Keys that only go
 * through `EmailService.sendPlatformEmail` (sent directly, never rendered by
 * `renderTemplate`) are listed in PLATFORM_ONLY_KEYS. A new key must either get
 * a template or be added to that list.
 */
describe('EmailProcessor template coverage', () => {
  const PLATFORM_ONLY_KEYS = new Set([
    'admin-invitation',
    'coop-created',
    'email-verification',
    'feature-request-notification',
    'feature-request-thanks',
    'login-email-change-notice',
    'magic-link',
    'migration-request',
    'password-reset',
    'waitlist-confirmation',
    'waitlist-notification',
  ]);

  function listSourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return listSourceFiles(full);
      return full.endsWith('.ts') && !full.endsWith('.spec.ts') ? [full] : [];
    });
  }

  function collectTemplateKeys(): string[] {
    const srcDir = resolve(__dirname, '../..');
    const keys = new Set<string>();
    for (const file of listSourceFiles(srcDir)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/templateKey\??:\s*([^,;\n]+)/g)) {
        for (const literal of match[1].matchAll(/'([a-z][a-z0-9-]*)'/g)) keys.add(literal[1]);
      }
    }
    return [...keys].filter((key) => !PLATFORM_ONLY_KEYS.has(key)).sort();
  }

  const keys = collectTemplateKeys();

  it('finds the queued template keys', () => {
    expect(keys).toEqual(
      expect.arrayContaining(['share-purchase', 'emancipation-household', 'ponto-expiry-warning']),
    );
  });

  it.each(keys)('renders "%s" without a missing-template placeholder', (key) => {
    const processor = new EmailProcessor({} as any);
    let html: string;
    try {
      html = processor.renderTemplate(key, { language: 'nl' }, 'Coöp & Co');
    } catch (error) {
      // Sparse sample data may make a real template throw; only a missing template matters here.
      expect((error as Error).message).not.toMatch(/template not found/i);
      return;
    }
    expect(html).not.toMatch(/template not found/i);
  });
});
