/** OpenID `email_verified`: Google sends a boolean, Apple a boolean or the string "true". */
export function isVerifiedClaim(claim: unknown): boolean {
  return claim === true || claim === 'true';
}
