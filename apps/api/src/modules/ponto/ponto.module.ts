import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BillingModule } from '../billing/billing.module';
import { BankImportModule } from '../bank-import/bank-import.module';
import { EmailModule } from '../email/email.module';
import { PontoClient } from './ponto.client';
import { PontoService } from './ponto.service';
import { PontoProcessor } from './ponto.processor';
import { PontoScheduler } from './ponto.scheduler';
import { PontoController } from './ponto.controller';
import { PontoAdminController } from './ponto.admin.controller';
import { PontoWebhookVerifier } from './ponto-webhook.verifier';
import { PONTO_REDIS_STORE, RedisPontoStore } from './ponto-redis.store';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'ponto' }),
    BillingModule,
    BankImportModule,
    EmailModule,
  ],
  controllers: [PontoController, PontoAdminController],
  providers: [
    { provide: PONTO_REDIS_STORE, useClass: RedisPontoStore },
    PontoClient,
    PontoService,
    PontoWebhookVerifier,
    PontoProcessor,
    PontoScheduler,
  ],
  exports: [PontoService],
})
export class PontoModule {}
