import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BillingModule } from '../billing/billing.module';
import { BankImportModule } from '../bank-import/bank-import.module';
import { EmailModule } from '../email/email.module';
import { RegisterModule } from '../register/register.module';
import { PontoClient } from './ponto.client';
import { PontoService } from './ponto.service';
import { PontoProcessor } from './ponto.processor';
import { PontoScheduler } from './ponto.scheduler';
import { PontoController } from './ponto.controller';
import { PontoAdminController } from './ponto.admin.controller';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'ponto' }),
    BillingModule,
    BankImportModule,
    EmailModule,
    RegisterModule,
  ],
  controllers: [PontoController, PontoAdminController],
  providers: [PontoClient, PontoService, PontoProcessor, PontoScheduler],
  exports: [PontoService],
})
export class PontoModule {}
