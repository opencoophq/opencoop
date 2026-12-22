import { ForbiddenException } from '@nestjs/common';

/**
 * The public demo logins shown on /demo (password `demo1234`), seeded by
 * `packages/database/prisma/seed-demo.ts` into the `demo` coop.
 *
 * Every visitor shares these accounts, so their credentials are read-only: no password
 * change or reset, no e-mail change, no MFA, no passkeys, no API keys. Otherwise one
 * visitor could lock the next one out. The login e-mail is the marker: it is unique, it is
 * read from the database (never from the request), and a demo account cannot change it.
 * Keep this list in step with the seed scripts.
 */
export const DEMO_ACCOUNT_EMAILS: ReadonlySet<string> = new Set([
  'admin@zonnecooperatie.be',
  'jan.peeters@email.be',
  'els.devos@email.be',
]);

export const DEMO_ACCOUNT_READ_ONLY = 'DEMO_ACCOUNT_READ_ONLY';
export const DEMO_ACCOUNT_READ_ONLY_MESSAGE = 'Demo account credentials cannot be modified';

/** True when this login e-mail belongs to a shared demo account. */
export function isDemoAccountEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  return DEMO_ACCOUNT_EMAILS.has(email.trim().toLowerCase());
}

/** The one 403 every blocked credential change on a demo account returns. */
export function demoAccountReadOnly(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: DEMO_ACCOUNT_READ_ONLY,
    message: DEMO_ACCOUNT_READ_ONLY_MESSAGE,
  });
}

/** Throws the demo 403 when `email` is a demo account's login e-mail. */
export function assertNotDemoAccount(email: string | null | undefined): void {
  if (isDemoAccountEmail(email)) throw demoAccountReadOnly();
}
