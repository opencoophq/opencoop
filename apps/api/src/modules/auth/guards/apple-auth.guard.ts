import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { isAppleLoginEnabled } from '../strategies/apple-login.config';
import { OAuthRelayService } from '../oauth-relay.service';
import { oauthAuthenticateOptions, prepareOAuthRelay } from './oauth-relay.guard-helper';

/** Thrown when Sign in with Apple is not configured; OAuthCallbackExceptionFilter turns it into /login?error=oauth. */
export class AppleLoginDisabledError extends Error {
  constructor() {
    super('Sign in with Apple is disabled (not configured or private key unusable)');
    this.name = 'AppleLoginDisabledError';
  }
}

@Injectable()
export class AppleAuthGuard extends AuthGuard('apple') {
  constructor(private readonly relay: OAuthRelayService) {
    super();
  }

  canActivate(context: ExecutionContext) {
    if (!isAppleLoginEnabled()) throw new AppleLoginDisabledError();
    return this.activate(context);
  }

  getAuthenticateOptions(context: ExecutionContext) {
    return oauthAuthenticateOptions(context.switchToHttp().getRequest());
  }

  private async activate(context: ExecutionContext): Promise<boolean> {
    await prepareOAuthRelay(this.relay, context.switchToHttp().getRequest(), 'apple');
    return (await super.canActivate(context)) as boolean;
  }
}
