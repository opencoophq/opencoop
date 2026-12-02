import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { HostsModule } from '../hosts/hosts.module';
import { CloudflareSaasClient } from './cloudflare-saas.client';
import { CustomDomainController } from './custom-domain.controller';
import { CustomDomainProofChecker } from './custom-domain-proof';
import { CustomDomainScheduler } from './custom-domain.scheduler';
import { CustomDomainService } from './custom-domain.service';

/**
 * Custom domain lifecycle (CD-9, #327). Off unless CUSTOM_DOMAINS_ENABLED and
 * CLOUDFLARE_SAAS_ENABLED are both `true`: the routes answer 404 and the
 * schedulers do nothing.
 */
@Module({
  // BillingModule: SubscriptionGuard on the controller needs BillingService.
  imports: [BillingModule, HostsModule],
  controllers: [CustomDomainController],
  providers: [
    CloudflareSaasClient,
    CustomDomainProofChecker,
    CustomDomainService,
    CustomDomainScheduler,
  ],
  exports: [CloudflareSaasClient, CustomDomainService],
})
export class CustomDomainsModule {}
