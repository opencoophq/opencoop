import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SubscribeNewsletterDto } from './dto/subscribe-newsletter.dto';
import { readNewsletterConfig } from './newsletter.config';

const BREVO_DOI_URL = 'https://api.brevo.com/v3/contacts/doubleOptinConfirmation';

/**
 * Public newsletter signup on opencoop.be (Armlab Brevo account, not a coop's key).
 *
 * Double opt-in is the only path: this service calls Brevo's DOI endpoint and
 * nothing else. Brevo sends the confirmation mail and adds the contact to the
 * list only after the click, so a direct call to our API cannot skip it.
 * Logs carry status codes only: no email address, no key, no mail content.
 */
@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  /** Whether the signup is configured. The site hides the form when it is not. */
  isEnabled(): boolean {
    return readNewsletterConfig().ok;
  }

  async subscribe(dto: SubscribeNewsletterDto): Promise<{ status: 'pending_confirmation' }> {
    const result = readNewsletterConfig();
    if (!result.ok) {
      this.logger.warn(`Newsletter signup disabled: ${result.reason}`);
      throw new ServiceUnavailableException({ status: 'disabled' });
    }
    const { apiKey, listId, templateIds, origin } = result.config;

    const attributes: Record<string, string> = {
      LANGUAGE: dto.locale,
      SOURCE: dto.source,
    };
    const firstName = dto.firstName?.trim();
    if (firstName) attributes.FIRSTNAME = firstName;

    let res: Response;
    try {
      res = await this.fetchImpl(BREVO_DOI_URL, {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          email: dto.email.trim().toLowerCase(),
          attributes,
          includeListIds: [listId],
          templateId: templateIds[dto.locale],
          redirectionUrl: `${origin}/${dto.locale}/nieuwsbrief/bevestigd`,
        }),
      });
    } catch (err) {
      this.logger.error(`Brevo DOI request failed: ${(err as Error).name}`);
      throw new BadGatewayException({ status: 'unavailable' });
    }

    if (res.ok) return { status: 'pending_confirmation' };

    this.logger.warn(`Brevo DOI request rejected: HTTP ${res.status}`);
    if (res.status === 400) throw new BadRequestException({ status: 'invalid' });
    throw new BadGatewayException({ status: 'unavailable' });
  }
}
