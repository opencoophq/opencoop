import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CustomDomainService } from './custom-domain.service';

@Injectable()
export class CustomDomainScheduler {
  private readonly logger = new Logger(CustomDomainScheduler.name);

  constructor(private readonly customDomains: CustomDomainService) {}

  /** Claims waiting for DNS or a certificate. Returns at once while the feature is off. */
  @Cron('*/30 * * * *')
  async pendingTick(): Promise<void> {
    await this.customDomains.recheckPending();
  }

  /** Every claim, so a lost CNAME, proof or certificate is noticed. */
  @Cron('45 4 * * *', { timeZone: 'Europe/Brussels' })
  async nightlyTick(): Promise<void> {
    this.logger.log('Rechecking cooperative custom domains');
    await this.customDomains.recheckAll();
  }
}
