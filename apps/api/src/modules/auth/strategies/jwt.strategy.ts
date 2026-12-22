import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  HostSessionScopeService,
  isPlatformRole,
  restrictCoopClaims,
  scopeFromClaims,
} from '../host-session-scope';

/**
 * Validates every access token (JwtAuthGuard and OptionalJwtAuthGuard).
 *
 * Host scope (CD-6) is enforced here, in one place for every JWT route:
 * `HostSessionScopeService.assertTokenFitsRequest` refuses a token whose scope differs
 * from the request host's scope, and a scoped token on another coop's route or a
 * `/system` route. The returned user of a scoped token lists only its coop and never a
 * platform role. With CUSTOM_DOMAINS_ENABLED off, an unscoped token behaves as before.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly hostScope: HostSessionScopeService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET'),
      passReqToCallback: true,
    });
  }

  async validate(
    req: Request,
    payload: {
      sub: string;
      email: string;
      role: string;
      type?: string;
      coopIds?: string[];
      coopPermissions?: Record<string, any>;
      sid?: string;
      sst?: number;
      sv?: number;
      scopeCoopId?: string;
      scopeHost?: string;
    },
  ) {
    // Reject MFA-pending tokens on normal routes
    if (payload.type === 'mfa-pending') {
      throw new UnauthorizedException('MFA verification required');
    }

    // One primary-key lookup per request. A deleted user fails here, and a
    // logout, password change or email change bumps sessionVersion, which
    // kills every access token signed before it. Tokens signed before the
    // `sv` claim existed count as version 0, so they keep working until the
    // user's first revocation or their 15-minute expiry.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { sessionVersion: true, emailVerified: true },
    });
    if (!user || (payload.sv ?? 0) !== user.sessionVersion) {
      throw new UnauthorizedException('Session revoked');
    }

    const scope = scopeFromClaims(payload);
    await this.hostScope.assertTokenFitsRequest(scope, req);
    if (scope && isPlatformRole(payload.role)) {
      throw new UnauthorizedException('Session scope not accepted');
    }
    if (!user.emailVerified) {
      // Only allow the registered recovery handlers, including for previously issued JWTs.
      const handler = req.method + ' ' + req.route?.path;
      if (
        !['GET /auth/me', 'POST /auth/resend-verification', 'POST /auth/logout'].includes(handler)
      ) {
        throw new ForbiddenException('Email verification required');
      }
    }
    const coops = restrictCoopClaims(
      { coopIds: payload.coopIds, coopPermissions: payload.coopPermissions },
      scope,
    );

    return {
      id: payload.sub,
      verificationRequired: !user.emailVerified,
      email: payload.email,
      role: payload.role,
      coopIds: coops.coopIds,
      coopPermissions: coops.coopPermissions,
      ...(scope ? { scopeCoopId: scope.coopId, scopeHost: scope.host } : {}),
      // Present only on access tokens issued with a server-side session.
      // Older access tokens omit both and keep working until they expire.
      ...(payload.sid ? { sid: payload.sid } : {}),
      ...(typeof payload.sst === 'number' ? { sst: payload.sst } : {}),
    };
  }
}
