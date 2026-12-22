import type { Prisma } from '@opencoop/database';

/**
 * Account state that can predate proof of the mailbox. Anyone can register someone else's
 * address, so none of it may survive the moment the owner proves that address.
 */
export const DROP_UNPROVEN_CREDENTIALS = {
  passwordHash: null,
  passwordResetToken: null,
  passwordResetExpires: null,
  mfaEnabled: false,
  mfaSecret: null,
  mfaRecoveryCodes: [] as string[],
  googleId: null,
  appleId: null,
};

/** Ends sessions, passkeys and API keys. The caller bumps `sessionVersion` in the same tx. */
export async function revokeUnprovenAccess(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<void> {
  await tx.webAuthnCredential.deleteMany({ where: { userId } });
  await tx.apiKey.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
  await tx.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
}

/**
 * Turns proof of the current mailbox into a verified account: confirmation link, sign-in
 * link or code, password reset, or a provider that verified the same address.
 *
 * Every credential and session from before the proof is dropped; `replacement` holds what
 * the owner supplies together with it. Shareholders with this email are linked in the same
 * transaction. A pending login email change keeps its own token: that is proof of another
 * address.
 *
 * Returns false, changing nothing, when the account no longer matches `email` (and
 * `claim`) or is already verified.
 */
export async function proveMailbox(
  tx: Prisma.TransactionClient,
  account: { id: string; email: string },
  replacement: Pick<
    Prisma.UserUpdateManyMutationInput,
    'passwordHash' | 'passwordResetToken' | 'passwordResetExpires' | 'googleId' | 'appleId'
  > = {},
  claim: Prisma.UserWhereInput = {},
): Promise<boolean> {
  const now = new Date();
  const claimed = await tx.user.updateMany({
    where: { ...claim, id: account.id, email: account.email, emailVerified: null },
    data: {
      ...DROP_UNPROVEN_CREDENTIALS,
      ...replacement,
      emailVerified: now,
      sessionVersion: { increment: 1 },
    },
  });
  if (claimed.count !== 1) return false;

  await tx.user.updateMany({
    where: { id: account.id, pendingEmail: null },
    data: { emailVerifyToken: null, emailVerifyExpires: null },
  });
  await revokeUnprovenAccess(tx, account.id, now);
  await tx.shareholder.updateMany({
    where: { email: { equals: account.email, mode: 'insensitive' }, userId: null },
    data: { userId: account.id },
  });
  return true;
}
