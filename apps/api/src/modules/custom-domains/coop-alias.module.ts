import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CoopAliasController } from './coop-alias.controller';
import { CoopAliasService } from './coop-alias.service';

/** Coop admin switch for the `<slug>.opencoop.be` alias (CD-13, #328). */
@Module({
  imports: [BillingModule],
  controllers: [CoopAliasController],
  providers: [CoopAliasService],
  exports: [CoopAliasService],
})
export class CoopAliasModule {}
