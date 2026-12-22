import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { AuthEmailService } from './auth-email.service';
import { OAuthService } from './oauth.service';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { EmancipationService } from './emancipation.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { LocalStrategy } from './strategies/local.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { AppleStrategy } from './strategies/apple.strategy';
import { resolveAppleLogin } from './strategies/apple-login.config';
import { WebAuthnService } from './webauthn.service';
import { HostSessionScopeService } from './host-session-scope';
import { RedisService } from './redis.service';
import { OAuthRelayService } from './oauth-relay.service';
import { SessionRotationInterceptor } from './session-rotation.interceptor';
import { UsersModule } from '../users/users.module';
import { EmailModule } from '../email/email.module';
import { CoopsModule } from '../coops/coops.module';
import { CoopAdminsModule } from '../coop-admins/coop-admins.module';
import { HostsModule } from '../hosts/hosts.module';

// Only register OAuth strategies if credentials are configured
const conditionalProviders: any[] = [];
if (process.env.GOOGLE_CLIENT_ID) {
  conditionalProviders.push(GoogleStrategy);
}
// Apple also needs a readable private key; otherwise it stays off (loudly) instead of crashing the API.
if (resolveAppleLogin()) {
  conditionalProviders.push(AppleStrategy);
}

@Module({
  imports: [
    UsersModule,
    PassportModule,
    EmailModule,
    CoopsModule,
    CoopAdminsModule,
    HostsModule,
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: {
          expiresIn: configService.get<string>('JWT_EXPIRES_IN', '7d'),
        },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    AuthEmailService,
    OAuthService,
    MagicLinkService,
    MfaService,
    EmancipationService,
    JwtStrategy,
    LocalStrategy,
    WebAuthnService,
    HostSessionScopeService,
    RedisService,
    OAuthRelayService,
    { provide: APP_INTERCEPTOR, useClass: SessionRotationInterceptor },
    ...conditionalProviders,
  ],
  exports: [AuthService, EmancipationService, HostSessionScopeService],
})
export class AuthModule {}
