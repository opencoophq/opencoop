/**
 * TLS options for an SMTP transport. Port 465 is TLS from the first byte.
 * Every other port starts in plaintext and upgrades with STARTTLS; without
 * `requireTLS`, a server or attacker that hides STARTTLS gets the login and
 * the mail in plaintext (CVE-2026-160626). With it, the send fails instead.
 */
export function smtpTlsOptions(port: number): { secure: boolean; requireTLS: boolean } {
  const secure = port === 465;
  return { secure, requireTLS: !secure };
}
