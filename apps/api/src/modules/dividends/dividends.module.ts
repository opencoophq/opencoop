import { Module } from '@nestjs/common';
import { RegisterModule } from '../register/register.module';
import { DividendsService } from './dividends.service';

@Module({
  // RegisterModule: the dividend cap reads paid-in capital from the share register.
  imports: [RegisterModule],
  providers: [DividendsService],
  exports: [DividendsService],
})
export class DividendsModule {}
