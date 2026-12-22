import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import { Prisma } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { hashToken } from '../../common/crypto/hash-token';
import { mergeAdminPermissions } from '../../common/utils/coop-permissions';
import { sessionExpiresAt, sessionRotationDue } from './session-lifetime';
import {
  assertNoPlatformRole,
  HostSessionScope,
  restrictCoopClaims,
  sameScope,
  scopeClaims,
  scopeFromClaims,
} from './host-session-scope';

type SessionUser = {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  preferredLanguage?: string;
  emailVerified?: Date | null;
  mfaEnabled?: boolean;
  coopAdminOf?: {
    coopId: string;
    permissionOverrides?: any;
    roles: { role: { permissions: any } }[];
  }[];
};

type StoredSession = {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
  revokedAt: Date | null;
  scopeCoopId?: string | null;
  scopeHost?: string | null;
  user?: SessionUser & { sessionVersion: number };
};

/**
 * JWT issuance and refresh-token lifecycle. Extracted from AuthService — this
 * is the security-critical core that mints access + refresh tokens, handles
 * the MFA-pending branch, rotates refresh tokens, and revokes them. AuthService
 * delegates to this service for all token issuance.
 *
 * A session stays valid until its hard maximum (`expiresAt`, 30 days from the
 * original login). Once the current refresh token is 24 hours old, a client
 * that opts in receives a replacement and the presented token is revoked.
 * Clients that do not opt in keep the original token until it expires, so a
 * deploy does not log existing browsers out.
 *
 * Host-scoped sessions (CD-6, see `host-session-scope.ts`): a session minted on a coop
 * host stores its scope on the refresh-token row and in the access token. A refresh
 * keeps that scope and works only when the request has the same scope.
 */
@Injectable()
export class TokenService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  /**
   * `options.scope` is the scope of the refresh request (`HostSessionScopeService
   * .forRequestHost`). It must equal the stored session's scope; a session never moves
   * between a coop host and the platform, so a refresh cannot widen or narrow it.
   */
  async refreshAccessToken(
    refreshToken: string,
    options?: { rotate?: boolean; now?: Date; scope?: HostSessionScope | null },
  ) {
    const now = options?.now ?? new Date();
    const tokenHash = hashToken(refreshToken);
    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            coopAdminOf: {
              include: {
                roles: { include: { role: true } },
              },
            },
          },
        },
      },
    });

    if (!storedToken || storedToken.revokedAt || storedToken.expiresAt <= now) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const scope = scopeFromClaims(storedToken);
    if (!sameScope(scope, options?.scope ?? null)) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    assertNoPlatformRole(storedToken.user, scope);

    let session: StoredSession = storedToken;
    let rotatedRefreshToken: string | undefined;
    if (options?.rotate && sessionRotationDue(storedToken.createdAt, now)) {
      const reissued = await this.revokeAndReissue(storedToken, now);
      if (!reissued) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
      session = {
        ...storedToken,
        id: reissued.id,
        createdAt: now,
        tokenHash: hashToken(reissued.raw),
      };
      rotatedRefreshToken = reissued.raw;
    }

    return {
      accessToken: this.signAccessToken(
        storedToken.user,
        session,
        storedToken.user.sessionVersion,
        scope,
      ),
      ...(rotatedRefreshToken ? { refreshToken: rotatedRefreshToken } : {}),
    };
  }

  /**
   * Reissue a session that is past the rotation interval. Returns null when the
   * row is missing, revoked, expired, still young, or lost a concurrent rotation.
   * A lost race must not fail the authenticated request that triggered it.
   */
  async rotateIfDue(sessionId: string, now = new Date()): Promise<string | null> {
    const stored = await this.prisma.refreshToken.findUnique({ where: { id: sessionId } });
    if (!stored || stored.revokedAt || stored.expiresAt <= now) return null;
    if (!sessionRotationDue(stored.createdAt, now)) return null;
    const reissued = await this.revokeAndReissue(stored, now);
    return reissued?.raw ?? null;
  }

  /**
   * End every session of the user: refresh tokens stop working, and the
   * version bump makes every access token already issued fail in JwtStrategy.
   */
  async revokeAllSessions(userId: string, now = new Date()) {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { sessionVersion: { increment: 1 } },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  /**
   * `scope` is the request's host scope (null on the platform). A scoped session refuses a
   * platform role, carries the scope claims, and lists only the scope coop.
   */
  async issueJwtForUser(
    user: SessionUser,
    mfaAlreadyVerified = false,
    now = new Date(),
    scope: HostSessionScope | null = null,
  ) {
    assertNoPlatformRole(user, scope);
    // If MFA is enabled and not yet verified, issue a short-lived mfa-pending token
    if (user.mfaEnabled && !mfaAlreadyVerified) {
      const mfaPayload = {
        sub: user.id,
        type: 'mfa-pending',
        ...scopeClaims(scope),
      };
      return {
        requiresMfa: true,
        mfaToken: this.jwtService.sign(mfaPayload, { expiresIn: '5m' }),
      };
    }

    // Read the version from the row, not from the caller's object: callers
    // load the user with different selects, and a missing value would sign
    // a token that is dead on arrival after the first revocation.
    const rawRefreshToken = randomBytes(32).toString('hex');
    const { created, sessionVersion } = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockSessionState(tx, user.id);
      if (current === null) {
        throw new UnauthorizedException('User not found');
      }
      // The caller checked a credential on the unverified account and the owner proved the
      // address meanwhile. That dropped the credential, so it may not open a session now.
      if (!user.emailVerified && current.emailVerified) {
        throw new UnauthorizedException('Session revoked');
      }
      const { sessionVersion } = current;
      const created = await tx.refreshToken.create({
        data: {
          tokenHash: hashToken(rawRefreshToken),
          userId: user.id,
          expiresAt: sessionExpiresAt(now),
          createdAt: now,
          ...scopeClaims(scope),
        },
      });
      return { created, sessionVersion };
    });

    return {
      accessToken: this.signAccessToken(
        user,
        { id: created.id, createdAt: now },
        sessionVersion,
        scope,
      ),
      refreshToken: rawRefreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        preferredLanguage: user.preferredLanguage,
        emailVerified: !!user.emailVerified,
      },
    };
  }

  private signAccessToken(
    user: SessionUser,
    session: { id: string; createdAt: Date },
    sessionVersion: number,
    scope: HostSessionScope | null = null,
  ) {
    const coopIds = (user.coopAdminOf ?? []).map((ca) => ca.coopId);
    const coopPermissions: Record<string, any> = {};
    for (const ca of user.coopAdminOf ?? []) {
      coopPermissions[ca.coopId] = mergeAdminPermissions(
        ca.roles.map((r) => r.role.permissions),
        ca.permissionOverrides,
      );
    }

    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      ...restrictCoopClaims(
        {
          ...(coopIds.length > 0 && { coopIds }),
          ...(Object.keys(coopPermissions).length > 0 && { coopPermissions }),
        },
        scope,
      ),
      ...scopeClaims(scope),
      sid: session.id,
      sst: Math.floor(session.createdAt.getTime() / 1000),
      sv: sessionVersion,
    };

    return this.jwtService.sign(payload, { expiresIn: '15m' });
  }

  /**
   * Revoke the presented row and insert its successor with the same hard
   * expiry. The compare-and-swap keeps two concurrent refreshes from both
   * believing they own the session; the loser gets null.
   */
  private async revokeAndReissue(
    stored: {
      id: string;
      userId: string;
      expiresAt: Date;
      scopeCoopId?: string | null;
      scopeHost?: string | null;
    },
    now: Date,
  ): Promise<{ id: string; raw: string } | null> {
    const raw = randomBytes(32).toString('hex');
    return this.prisma.$transaction(async (tx) => {
      if ((await this.lockSessionState(tx, stored.userId)) === null) return null;
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count !== 1) return null;
      const created = await tx.refreshToken.create({
        data: {
          tokenHash: hashToken(raw),
          userId: stored.userId,
          expiresAt: stored.expiresAt,
          createdAt: now,
          // The successor keeps the session's host scope.
          ...scopeClaims(scopeFromClaims(stored)),
        },
      });
      return { id: created.id, raw };
    });
  }

  /**
   * Read the user's sessionVersion and verification under a FOR SHARE row lock. revokeAllSessions
   * updates that row first, so a refresh row created under this lock is either
   * committed before the revocation (and revoked by it) or created after it
   * (and paired with the new version). Without the lock, a row inserted while
   * a revocation runs could escape its updateMany. Returns null when the user
   * no longer exists.
   */
  private async lockSessionState(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<{ sessionVersion: number; emailVerified: Date | null } | null> {
    const rows = await tx.$queryRaw<{ sessionVersion: number; emailVerified: Date | null }[]>`
      SELECT "sessionVersion", "emailVerified" FROM "users" WHERE "id" = ${userId} FOR SHARE`;
    return rows[0] ?? null;
  }
}
