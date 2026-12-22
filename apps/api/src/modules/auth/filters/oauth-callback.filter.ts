import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { AppUrlService } from '../../../common/urls/app-url.service';
import { verifiedRelayState } from '../guards/oauth-relay.guard-helper';
import { OAuthRelayError } from '../oauth-relay.service';

/**
 * Applied to the Google/Apple OAuth start and callback routes. A failed code exchange
 * (or any other error while finishing an OAuth login) sends the user back to
 * the login page with ?error=oauth instead of a bare 500, and is still
 * reported to GlitchTip.
 *
 * A login relayed for a coop host (CD-7) goes back to that host, but only once its
 * state passed every check (signature, expiry, environment, single use, host still
 * owned by the coop). Any other failure goes to the platform login page.
 *
 * Only the path is logged: the query holds the provider code and the state.
 */
@Catch()
export class OAuthCallbackExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(OAuthCallbackExceptionFilter.name);

  constructor(private readonly urls: AppUrlService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest();
    const res = host.switchToHttp().getResponse();
    const path = typeof req?.url === 'string' ? req.url.split('?')[0] : req?.url;
    if (exception instanceof OAuthRelayError) {
      // An expected refusal (expired, replayed, tampered...): the reason only, at info,
      // and no GlitchTip event.
      this.logger.log(`OAuth relay refused on ${req?.method} ${path}: ${exception.reason}`);
    } else {
      const message = exception instanceof Error ? exception.message : String(exception);
      this.logger.warn(`OAuth login failed on ${req?.method} ${path}: ${message}`);
      // A disabled provider was already reported once at boot; don't flood GlitchTip per click.
      if (!(exception instanceof Error && exception.name === 'AppleLoginDisabledError')) {
        Sentry.captureException(exception);
      }
    }

    if (res.headersSent) return;
    const relayed = verifiedRelayState(req);
    const base = relayed ? `https://${relayed.host}` : this.urls.platformBaseUrl();
    res.redirect(`${base}/login?error=oauth`);
  }
}
