import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BillingModule } from '../billing/billing.module';
import { ShareholderNotesController } from './shareholder-notes.controller';
import { ShareholderNotesService } from './shareholder-notes.service';

@Module({
  imports: [AuditModule, BillingModule],
  controllers: [ShareholderNotesController],
  providers: [ShareholderNotesService],
  exports: [ShareholderNotesService],
})
export class ShareholderNotesModule {}
