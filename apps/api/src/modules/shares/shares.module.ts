import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ShareClassesService } from './share-classes.service';

@Module({
  imports: [BillingModule],
  providers: [ShareClassesService],
  exports: [ShareClassesService],
})
export class SharesModule {}
