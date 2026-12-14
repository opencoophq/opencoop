import {
  brusselsDateTime,
  buildChargeCardRequestNotice,
  CHARGE_CARD_REQUEST_NOTICE_COPY,
  chargeCardRequestNoticeSubject,
  type ChargeCardRequestNoticeData,
} from './charge-card-request-notice';

const data = (
  overrides: Partial<ChargeCardRequestNoticeData> = {},
): ChargeCardRequestNoticeData => ({
  coopName: 'Zonnecoop Test',
  cardLabel: 'Auto werk',
  // 14 Dec 2026 10:05 UTC = 11:05 in Brussels (CET, UTC+1).
  requestedAt: '2026-12-14T10:05:00.000Z',
  dashboardUrl: 'https://opencoop.test/nl/dashboard/admin/charge-cards',
  logoUrl: 'https://opencoop.test/uploads/logos/logo.png',
  ...overrides,
});

describe('charge card request notice', () => {
  it('uses the subject with the coop name', () => {
    expect(buildChargeCardRequestNotice(data()).subject).toBe(
      'Nieuwe laadpasaanvraag bij Zonnecoop Test',
    );
  });

  it('keeps a coop name with a line break on one subject line', () => {
    expect(chargeCardRequestNoticeSubject('Evil\r\nBcc: x@example.com')).toBe(
      'Nieuwe laadpasaanvraag bij Evil Bcc: x@example.com',
    );
  });

  it('shows the time as dd/mm/jjjj om uu:mm in Brussels time, winter and summer', () => {
    expect(brusselsDateTime('2026-12-14T10:05:00.000Z')).toEqual({
      date: '14/12/2026',
      time: '11:05',
    });
    // CEST, UTC+2; also crosses midnight.
    expect(brusselsDateTime('2026-07-01T22:30:00.000Z')).toEqual({
      date: '02/07/2026',
      time: '00:30',
    });
    expect(brusselsDateTime('not a date')).toBeNull();
  });

  it('renders title, intro, card, time, button, login hint, footer and preheader in the HTML', () => {
    const { html } = buildChargeCardRequestNotice(data());
    expect(html).toContain('Nieuwe laadpasaanvraag');
    expect(html).toContain('Er is een nieuwe laadpasaanvraag binnengekomen bij Zonnecoop Test.');
    expect(html).toContain('<strong>Kaart:</strong> Auto werk');
    expect(html).toContain('<strong>Ontvangen op:</strong> 14/12/2026 om 11:05 (Brusselse tijd)');
    expect(html).toContain('>Aanvraag bekijken</a>');
    expect(html).toContain('href="https://opencoop.test/nl/dashboard/admin/charge-cards"');
    expect(html).toContain('U moet inloggen om de aanvraag te bekijken.');
    expect(html).toContain(CHARGE_CARD_REQUEST_NOTICE_COPY.preheader);
    expect(html).toContain('Een beheerder kan dit wijzigen onder Instellingen.');
    expect(html).toContain('src="https://opencoop.test/uploads/logos/logo.png"');
    expect(html).toContain('max-width:600px');
    // 48px bulletproof button.
    expect(html).toMatch(/height="48"[^>]*bgcolor="#1e40af"/);
  });

  it('has a plain-text part with the visible URL', () => {
    const { text } = buildChargeCardRequestNotice(data());
    expect(text).toContain('Kaart: Auto werk');
    expect(text).toContain('Ontvangen op: 14/12/2026 om 11:05 (Brusselse tijd)');
    expect(text).toContain(
      'Aanvraag bekijken: https://opencoop.test/nl/dashboard/admin/charge-cards',
    );
    expect(text).not.toContain('<');
  });

  it('says so when the card has no label', () => {
    const { html, text } = buildChargeCardRequestNotice(data({ cardLabel: '   ' }));
    expect(html).toContain('<strong>Kaart:</strong> geen label opgegeven');
    expect(text).toContain('Kaart: geen label opgegeven');
  });

  it('escapes the coop name and card label in the HTML', () => {
    const { html } = buildChargeCardRequestNotice(
      data({ coopName: 'A&B <script>', cardLabel: '<img src=x onerror=alert(1)>' }),
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('A&amp;B &lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('drops a non-http logo or link instead of putting it in src or href', () => {
    const { html } = buildChargeCardRequestNotice(
      data({ logoUrl: 'javascript:alert(1)', dashboardUrl: 'javascript:alert(1)' }),
    );
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img');
  });

  it('omits the logo row when the coop has no logo', () => {
    expect(buildChargeCardRequestNotice(data({ logoUrl: null })).html).not.toContain('<img');
  });

  it('carries no shareholder data: only coop name, label, time and the fixed link', () => {
    // The builder takes no shareholder fields at all; the input type is the guarantee.
    // Guard against someone adding one: every key of the input is listed here.
    expect(Object.keys(data()).sort()).toEqual(
      ['cardLabel', 'coopName', 'dashboardUrl', 'logoUrl', 'requestedAt'].sort(),
    );
  });
});
