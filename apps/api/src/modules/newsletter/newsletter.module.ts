import { Module } from '@nestjs/common';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';

@Module({
  controllers: [NewsletterController],
  providers: [{ provide: NewsletterService, useFactory: () => new NewsletterService() }],
})
export class NewsletterModule {}
