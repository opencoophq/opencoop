import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { SubscribeNewsletterDto } from './dto/subscribe-newsletter.dto';
import { NewsletterService } from './newsletter.service';

@ApiTags('Newsletter')
@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly newsletterService: NewsletterService) {}

  /** Lets the site hide the form until the Brevo settings exist. Gives no reason. */
  @Public()
  @Get('status')
  @ApiOperation({ summary: 'Whether the newsletter signup is configured' })
  status(): { enabled: boolean } {
    return { enabled: this.newsletterService.isEnabled() };
  }

  @Public()
  @Post('subscriptions')
  @HttpCode(202)
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({
    summary:
      'Start a double opt-in signup for the OpenCoop newsletter (contact joins after the click)',
  })
  subscribe(@Body() dto: SubscribeNewsletterDto) {
    return this.newsletterService.subscribe(dto);
  }
}
