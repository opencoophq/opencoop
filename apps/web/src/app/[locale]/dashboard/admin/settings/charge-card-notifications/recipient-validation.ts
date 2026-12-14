/** Message keys under `chargeCards.notifications.errors`. */
export type RecipientErrorKey = 'required' | 'invalid' | 'duplicate' | 'limit' | 'saveFailed';

// Same shape check as most mail clients: something@something.tld, no spaces.
// The API checks again (class-validator isEmail) and has the final say.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Client-side check before the POST. Null when the address may be sent. */
export function validateRecipientEmail(
  raw: string,
  existing: string[],
  max: number,
): RecipientErrorKey | null {
  const email = raw.trim().toLowerCase();
  if (!email) return 'required';
  if (email.length > 254 || !EMAIL_SHAPE.test(email)) return 'invalid';
  if (existing.some((e) => e.toLowerCase() === email)) return 'duplicate';
  if (existing.length >= max) return 'limit';
  return null;
}

/** Maps an API error code to a message key. Anything unknown is a failed save. */
export function recipientErrorKey(code: string | undefined): RecipientErrorKey {
  switch (code) {
    case 'EMAIL_REQUIRED':
      return 'required';
    case 'INVALID_EMAIL':
      return 'invalid';
    case 'DUPLICATE_RECIPIENT':
      return 'duplicate';
    case 'RECIPIENT_LIMIT':
      return 'limit';
    default:
      return 'saveFailed';
  }
}
