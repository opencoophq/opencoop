import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
} from '@simplewebauthn/server/script/types';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from './redis.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { RelyingParty, RequestHostService } from '../hosts/request-host.service';
import { assertNoPlatformRole, HostSessionScopeService } from './host-session-scope';

const notAMember = () =>
  new ForbiddenException('Passkeys on this site are for members of this cooperative');

function bufferToBase64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

/**
 * Redis key for a pending challenge. A platform RP keeps the key it always had. A tenant
 * RP puts its RP ID in the key, so a challenge issued on one host is never found by a
 * verification on another host (cross-host replay). `id` is a user id or a base64url
 * challenge; neither contains `:`, so the two key shapes cannot collide.
 */
function challengeKey(kind: 'reg' | 'auth', rp: RelyingParty, id: string): string {
  return rp.scope === 'tenant'
    ? `webauthn:${kind}:host:${rp.rpId}:${id}`
    : `webauthn:${kind}:${id}`;
}

/**
 * Passkeys (WebAuthn).
 *
 * The relying party is per request (CD-6, #326). Every method takes the request's `Host`
 * header and asks `RequestHostService` for the RP:
 * - flag off, platform host, or a host no coop owns: the platform RP from `FRONTEND_URL`,
 *   with the same Redis keys as before; existing passkeys keep working.
 * - an ACTIVE custom domain or enabled alias: RP ID = that host, origin `https://<host>`.
 *   A passkey made there works only there. Only a member of the coop that owns the host
 *   (shareholder, guardian of a shareholder, or coop admin) can register one or log in
 *   with one; anyone else is refused, so host A never logs a user into coop B's portal.
 */
@Injectable()
export class WebAuthnService {
  readonly rpName: string;
  /** Platform relying party ID (from `FRONTEND_URL`). Tenant hosts use their own. */
  readonly rpId: string;
  /** Platform origin the browser must report, scheme and port included. */
  readonly origin: string;

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private redisService: RedisService,
    private readonly urls: AppUrlService,
    private readonly hosts: RequestHostService,
    private readonly scopes: HostSessionScopeService,
  ) {
    const { rpId, origin } = this.urls.relyingParty();
    this.rpName = this.configService.get('WEBAUTHN_RP_NAME', 'OpenCoop');
    this.rpId = rpId;
    this.origin = origin;
  }

  async generateRegistrationOptions(userId: string, host?: string) {
    const rp = await this.hosts.relyingParty(host);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { webAuthnCredentials: true },
    });
    if (!user) throw new NotFoundException('User not found');
    await this.assertMayUsePasskeys(rp, user, notAMember);

    const excludeCredentials = user.webAuthnCredentials.map((cred) => ({
      id: bufferToBase64url(cred.credentialId),
      transports: cred.transports as AuthenticatorTransportFuture[],
    }));

    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: rp.rpId,
      userName: user.email,
      userDisplayName: user.name || user.email,
      excludeCredentials,
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    await this.redisService.setChallenge(challengeKey('reg', rp, userId), options.challenge, 300);
    return options;
  }

  async verifyRegistration(
    userId: string,
    response: RegistrationResponseJSON,
    friendlyName?: string,
    host?: string,
  ) {
    const rp = await this.hosts.relyingParty(host);
    if (rp.scope === 'tenant') {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true },
      });
      if (!user) throw notAMember();
      await this.assertMayUsePasskeys(rp, user, notAMember);
    }
    const expectedChallenge = await this.redisService.getChallenge(challengeKey('reg', rp, userId));
    if (!expectedChallenge) {
      throw new BadRequestException('Registration challenge expired');
    }

    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpId,
    });

    if (!verification.verified || !verification.registrationInfo) {
      throw new BadRequestException('Registration verification failed');
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

    // credential.id is a Base64URL string in v13
    await this.prisma.webAuthnCredential.create({
      data: {
        userId,
        credentialId: Buffer.from(credential.id, 'base64url'),
        publicKey: Buffer.from(credential.publicKey),
        counter: BigInt(credential.counter),
        credentialDeviceType,
        credentialBackedUp,
        transports: (credential.transports ?? []) as string[],
        friendlyName,
      },
    });

    return { verified: true };
  }

  async generateAuthenticationOptions(email?: string, host?: string) {
    const rp = await this.hosts.relyingParty(host);
    let allowCredentials: { id: string; transports?: AuthenticatorTransportFuture[] }[] | undefined;

    if (email) {
      const user = await this.prisma.user.findUnique({
        where: { email: email.toLowerCase() },
        include: { webAuthnCredentials: true },
      });
      // On a tenant host, a non-member gets the same answer as an unknown email.
      const listed = user && (await this.mayUsePasskeys(rp, user));
      if (user && listed && user.webAuthnCredentials.length > 0) {
        allowCredentials = user.webAuthnCredentials.map((cred) => ({
          id: bufferToBase64url(cred.credentialId),
          transports: cred.transports as AuthenticatorTransportFuture[],
        }));
      }
    }

    const options = await generateAuthenticationOptions({
      rpID: rp.rpId,
      userVerification: 'preferred',
      allowCredentials,
    });

    // Store challenge keyed by its value for lookup during verification
    await this.redisService.setChallenge(
      challengeKey('auth', rp, options.challenge),
      options.challenge,
      300,
    );
    return options;
  }

  async verifyAuthentication(response: AuthenticationResponseJSON, host?: string) {
    const rp = await this.hosts.relyingParty(host);
    // Find the credential by its base64url-encoded ID
    const credentialIdBuf = Buffer.from(response.id, 'base64url');
    const credential = await this.prisma.webAuthnCredential.findUnique({
      where: { credentialId: credentialIdBuf },
      include: {
        user: {
          include: {
            coopAdminOf: {
              select: {
                coopId: true,
                permissionOverrides: true,
                roles: { select: { role: { select: { permissions: true } } } },
              },
            },
          },
        },
      },
    });

    if (!credential) {
      throw new BadRequestException('Unknown credential');
    }

    // Extract challenge from clientDataJSON to look up stored challenge
    const clientDataStr = Buffer.from(response.response.clientDataJSON, 'base64url').toString(
      'utf-8',
    );
    const challengeMatch = clientDataStr.match(/"challenge"\s*:\s*"([^"]+)"/);
    const challenge = challengeMatch?.[1] ?? '';
    const expectedChallenge = await this.redisService.getChallenge(
      challengeKey('auth', rp, challenge),
    );

    if (!expectedChallenge) {
      throw new BadRequestException('Authentication challenge expired');
    }

    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpId,
      credential: {
        id: bufferToBase64url(credential.credentialId),
        publicKey: credential.publicKey,
        counter: Number(credential.counter),
        transports: credential.transports as AuthenticatorTransportFuture[],
      },
    });

    if (!verification.verified) {
      throw new BadRequestException('Authentication verification failed');
    }
    // Cross-coop guard: a valid passkey for this host still logs in only a member of the
    // coop that owns the host (same message as a failed signature), and never a platform
    // role (PLATFORM_ROLE_ON_TENANT_HOST). No counter update when refused.
    await this.assertMayUsePasskeys(
      rp,
      credential.user,
      () => new BadRequestException('Authentication verification failed'),
    );

    // Update counter and lastUsedAt
    await this.prisma.webAuthnCredential.update({
      where: { id: credential.id },
      data: {
        counter: BigInt(verification.authenticationInfo.newCounter),
        lastUsedAt: new Date(),
      },
    });

    return credential.user;
  }

  /**
   * Throws unless the user may use passkeys on this RP. A platform RP allows everyone, as
   * before. A tenant RP refuses a platform role (`PLATFORM_ROLE_ON_TENANT_HOST`) and
   * anyone who is not a member of the host's coop (`HostSessionScopeService
   * .isCoopMember`: coop admin, or user / guardian of an ACTIVE, not deceased shareholder).
   */
  private async assertMayUsePasskeys(
    rp: RelyingParty,
    user: { id: string; role?: unknown },
    denied: () => Error,
  ): Promise<void> {
    if (rp.scope === 'platform') return;
    const scope = await this.scopes.forRelyingParty(rp).catch(() => null);
    if (!scope) throw denied();
    assertNoPlatformRole(user, scope);
    if (!(await this.scopes.isCoopMember(user.id, scope.coopId))) throw denied();
  }

  private async mayUsePasskeys(rp: RelyingParty, user: { id: string; role?: unknown }) {
    return this.assertMayUsePasskeys(rp, user, () => new Error('denied')).then(
      () => true,
      () => false,
    );
  }

  async listCredentials(userId: string) {
    return this.prisma.webAuthnCredential.findMany({
      where: { userId },
      select: {
        id: true,
        friendlyName: true,
        credentialDeviceType: true,
        credentialBackedUp: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async deleteCredential(userId: string, credentialId: string) {
    const credential = await this.prisma.webAuthnCredential.findFirst({
      where: { id: credentialId, userId },
    });
    if (!credential) {
      throw new NotFoundException('Credential not found');
    }
    await this.prisma.webAuthnCredential.delete({ where: { id: credentialId } });
    return { deleted: true };
  }

  async renameCredential(userId: string, credentialId: string, friendlyName: string) {
    const credential = await this.prisma.webAuthnCredential.findFirst({
      where: { id: credentialId, userId },
    });
    if (!credential) {
      throw new NotFoundException('Credential not found');
    }
    await this.prisma.webAuthnCredential.update({
      where: { id: credentialId },
      data: { friendlyName },
    });
    return { updated: true };
  }
}
