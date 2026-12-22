import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { OAuthRelayService } from '../oauth-relay.service';
import { oauthAuthenticateOptions, prepareOAuthRelay } from './oauth-relay.guard-helper';

@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
  constructor(private readonly relay: OAuthRelayService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await prepareOAuthRelay(this.relay, context.switchToHttp().getRequest(), 'google');
    return (await super.canActivate(context)) as boolean;
  }

  getAuthenticateOptions(context: ExecutionContext) {
    return oauthAuthenticateOptions(context.switchToHttp().getRequest());
  }
}
