import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { TokenService } from './token.service';
import type { HostSessionScope } from './host-session-scope';

/**
 * OAuth (Google / Apple) login. Extracted from AuthService — resolves or
 * provisions a User from a provider identity, links any orphan shareholders,
 * audits the login, and delegates JWT issuance to TokenService. AuthController
 * delegates the OAuth callbacks here.
 */
@Injectable()
export class OAuthService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private tokenService: TokenService,
  ) {}

  async handleOAuthLogin(
    provider: 'google' | 'apple',
    data: { providerId: string; email: string; name?: string },
    ip?: string,
    userAgent?: string,
  ) {
    return this.tokenService.issueJwtForUser(
      await this.resolveOAuthUser(provider, data, ip, userAgent),
    );
  }

  /**
   * Finds, links or creates the user for a provider identity and audits the login, but
   * issues no token. The OAuth relay (CD-7) issues the tokens later, when the coop host
   * redeems its one-time code.
   */
  async resolveOAuthUser(
    provider: 'google' | 'apple',
    data: { providerId: string; email: string; name?: string },
    ip?: string,
    userAgent?: string,
  ) {
    const providerIdField = provider === 'google' ? 'googleId' : 'appleId';

    // 1. Check if user already linked by provider ID
    let user = await this.prisma.user.findFirst({
      where: { [providerIdField]: data.providerId },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });

    if (user) {
      this.linkOrphanShareholders(user.id, user.email).catch((err) =>
        console.error('Failed to link orphan shareholders:', err.message),
      );
      await this.auditService.log({
        entity: 'Auth',
        entityId: user.id,
        action: 'LOGIN',
        changes: [{ field: 'method', oldValue: null, newValue: provider }],
        actorId: user.id,
        ipAddress: ip,
        userAgent,
      });
      return user;
    }

    // 2. Check if user exists by email
    user = await this.prisma.user.findUnique({
      where: { email: data.email.toLowerCase() },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });

    if (user) {
      // Link provider to existing user
      await this.prisma.user.update({
        where: { id: user.id },
        data: { [providerIdField]: data.providerId },
      });
      this.linkOrphanShareholders(user.id, user.email).catch((err) =>
        console.error('Failed to link orphan shareholders:', err.message),
      );
      await this.auditService.log({
        entity: 'Auth',
        entityId: user.id,
        action: 'LOGIN',
        changes: [{ field: 'method', oldValue: null, newValue: provider }],
        actorId: user.id,
        ipAddress: ip,
        userAgent,
      });
      return user;
    }

    // 3. Create new user (no password, OAuth-only)
    const newUser = await this.prisma.user.create({
      data: {
        email: data.email.toLowerCase(),
        name: data.name || null,
        [providerIdField]: data.providerId,
        emailVerified: new Date(), // OAuth-verified email
      },
    });

    this.linkOrphanShareholders(newUser.id, newUser.email).catch((err) =>
      console.error('Failed to link orphan shareholders:', err.message),
    );

    await this.auditService.log({
      entity: 'Auth',
      entityId: newUser.id,
      action: 'LOGIN',
      changes: [{ field: 'method', oldValue: null, newValue: provider }],
      actorId: newUser.id,
      ipAddress: ip,
      userAgent,
    });

    return { ...newUser, coopAdminOf: [] };
  }

  /**
   * The one place that mints the session for a redeemed OAuth relay code (CD-7). The
   * session is host-scoped (CD-6): it carries `scope`, lists only the scope coop, and a
   * platform role is refused (`PLATFORM_ROLE_ON_TENANT_HOST`) by TokenService.
   */
  async issueRelaySession(redeemed: { userId: string }, scope: HostSessionScope) {
    return this.issueForUserId(redeemed.userId, scope);
  }

  /**
   * The role of the account a provider identity maps to today (by provider id, then by
   * email), without creating or linking anything. Null when no account exists yet. Used
   * to refuse a platform role before a relayed login changes any account.
   */
  async findOAuthUserRole(
    provider: 'google' | 'apple',
    data: { providerId: string; email: string },
  ): Promise<{ role: unknown } | null> {
    const providerIdField = provider === 'google' ? 'googleId' : 'appleId';
    const byProvider = await this.prisma.user.findFirst({
      where: { [providerIdField]: data.providerId },
      select: { role: true },
    });
    if (byProvider) return byProvider;
    return this.prisma.user.findUnique({
      where: { email: data.email.toLowerCase() },
      select: { role: true },
    });
  }

  /** Session tokens (or the MFA step) for a user that `resolveOAuthUser` returned earlier. */
  async issueForUserId(userId: string, scope: HostSessionScope | null = null) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });
    if (!user) throw new UnauthorizedException('User not found');
    return this.tokenService.issueJwtForUser(user, false, new Date(), scope);
  }

  private async linkOrphanShareholders(userId: string, email: string): Promise<void> {
    await this.prisma.shareholder.updateMany({
      where: { email: { equals: email, mode: 'insensitive' }, userId: null },
      data: { userId },
    });
  }
}
