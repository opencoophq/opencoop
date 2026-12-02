import { ArgumentsHost, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { AppUrlService } from '../../../common/urls/app-url.service';
import { OAuthRelayError } from '../oauth-relay.service';

/**
 * Google start route only. A refused relay start (CD-7) goes to the platform login page
 * with ?error=oauth. It catches OAuthRelayError and nothing else, and that error is only
 * thrown with CUSTOM_DOMAINS_ENABLED on, so with the flag off this route behaves as
 * before. Never redirects to the request host: it was not accepted.
 */
@Catch(OAuthRelayError)
export class OAuthRelayStartFilter implements ExceptionFilter {
  private readonly logger = new Logger(OAuthRelayStartFilter.name);

  constructor(private readonly urls: AppUrlService) {}

  catch(exception: OAuthRelayError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    this.logger.warn(`OAuth relay start refused: ${exception.reason}`);
    if (res.headersSent) return;
    res.redirect(`${this.urls.platformBaseUrl()}/login?error=oauth`);
  }
}
