import { escapeHtml } from './escape-html';

/**
 * Notice to a coop's external charge-card notification recipients
 * (`charge_card_notification_recipients`) that a new charge card was requested.
 *
 * GDPR: the mail names only the coop, the card label and the time. It never
 * contains the shareholder's name, address, national number or any id, not in
 * the subject, the preheader or the URL. Recipients must log in to see more.
 *
 * All copy lives in CHARGE_CARD_REQUEST_NOTICE_COPY below (Dutch, formal u-form,
 * final copy by Noa, Dec 2026). Change wording there only.
 */
export const CHARGE_CARD_REQUEST_NOTICE_COPY = {
  subject: 'Nieuwe laadpasaanvraag bij {coopName}',
  preheader: 'Er is een nieuwe aanvraag. Log in om deze te bekijken.',
  title: 'Nieuwe laadpasaanvraag',
  intro: 'Er is een nieuwe laadpasaanvraag binnengekomen bij {coopName}.',
  cardLabel: 'Kaart',
  noLabel: 'geen label opgegeven',
  receivedAt: 'Ontvangen op',
  receivedAtValue: '{date} om {time} (Brusselse tijd)',
  button: 'Aanvraag bekijken',
  loginHint: 'U moet inloggen om de aanvraag te bekijken.',
  footer:
    'U ontvangt deze e-mail omdat uw adres is toegevoegd aan de meldingen voor laadpasaanvragen van {coopName}. Een beheerder kan dit wijzigen onder Instellingen.',
} as const;

/** templateKey of the queued job and the email_logs row. */
export const CHARGE_CARD_REQUEST_NOTICE_TEMPLATE = 'charge-card-request-notice';

/** Path of the admin charge-card list. Dutch locale: the copy is Dutch. */
export const CHARGE_CARD_REQUEST_NOTICE_PATH = '/nl/dashboard/admin/charge-cards';

export interface ChargeCardRequestNoticeData {
  coopName: string;
  cardLabel: string | null;
  /** ISO timestamp of the request (ChargeCard.requestedAt). */
  requestedAt: string;
  /** Absolute URL of the admin charge-card list. */
  dashboardUrl: string;
  /** Absolute URL of the coop logo, or null. */
  logoUrl: string | null;
}

export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
}

const fill = (template: string, tokens: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(tokens, name) ? tokens[name] : match,
  );

/** Subject lines are a single header line: no CR/LF from a coop name. */
const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();

/** `dd/mm/jjjj` and `uu:mm` in Europe/Brussels. Invalid input gives null. */
export function brusselsDateTime(iso: string): { date: string; time: string } | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Brussels',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('day')}/${get('month')}/${get('year')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}

export function chargeCardRequestNoticeSubject(coopName: string): string {
  return fill(CHARGE_CARD_REQUEST_NOTICE_COPY.subject, { coopName: oneLine(coopName) });
}

/** Only http(s) URLs reach an href or src. */
function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function buildChargeCardRequestNotice(data: ChargeCardRequestNoticeData): RenderedMail {
  const c = CHARGE_CARD_REQUEST_NOTICE_COPY;
  const coopName = oneLine(data.coopName);
  const label = data.cardLabel?.trim() || null;
  const when = brusselsDateTime(data.requestedAt);
  const url = safeUrl(data.dashboardUrl) ?? '';
  const logo = safeUrl(data.logoUrl);

  const receivedText = when ? fill(c.receivedAtValue, when) : data.requestedAt;
  const subject = chargeCardRequestNoticeSubject(coopName);

  const text = [
    c.title,
    '',
    fill(c.intro, { coopName }),
    '',
    `${c.cardLabel}: ${label ?? c.noLabel}`,
    `${c.receivedAt}: ${receivedText}`,
    '',
    `${c.button}: ${url}`,
    c.loginHint,
    '',
    '--',
    fill(c.footer, { coopName }),
    '',
  ].join('\n');

  const h = escapeHtml;
  const eCoop = h(coopName);
  const eUrl = h(url);
  // 600px, white card on light grey, table layout and inline styles for mail
  // clients. The button is a "bulletproof" table cell link, 48px high; white on
  // #1e40af has a contrast ratio of 8.6:1.
  const html = `<!DOCTYPE html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${h(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f3f4f6;">${h(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f4f6;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border-radius:8px;">
${
  logo
    ? `<tr><td align="left" style="padding:24px 32px 0 32px;"><img src="${h(logo)}" alt="${eCoop}" height="40" style="display:block;height:40px;width:auto;max-width:200px;border:0;"></td></tr>`
    : ''
}
<tr><td style="padding:24px 32px 8px 32px;font-family:Arial,Helvetica,sans-serif;color:#111827;">
<h1 style="margin:0 0 16px 0;font-size:22px;line-height:28px;font-weight:bold;color:#111827;">${h(c.title)}</h1>
<p style="margin:0 0 16px 0;font-size:16px;line-height:24px;">${h(fill(c.intro, { coopName }))}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;">
<tr><td style="padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#111827;">
<strong>${h(c.cardLabel)}:</strong> ${h(label ?? c.noLabel)}<br>
<strong>${h(c.receivedAt)}:</strong> ${h(receivedText)}
</td></tr>
</table>
</td></tr>
<tr><td align="left" style="padding:16px 32px 8px 32px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" height="48" bgcolor="#1e40af" style="border-radius:6px;background-color:#1e40af;">
<a href="${eUrl}" target="_blank" style="display:inline-block;padding:0 24px;line-height:48px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">${h(c.button)}</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:8px 32px 24px 32px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#374151;">
<p style="margin:0 0 8px 0;">${h(c.loginHint)}</p>
<p style="margin:0;word-break:break-all;"><a href="${eUrl}" style="color:#1e40af;">${eUrl}</a></p>
</td></tr>
<tr><td style="padding:16px 32px 24px 32px;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#4b5563;">
${h(fill(c.footer, { coopName }))}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return { subject, html, text };
}
