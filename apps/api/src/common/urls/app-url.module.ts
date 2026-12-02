import { Global, Module } from '@nestjs/common';
import { AppUrlService } from './app-url.service';

/** Global: any provider, controller, or filter can inject `AppUrlService`. */
@Global()
@Module({
  providers: [AppUrlService],
  exports: [AppUrlService],
})
export class AppUrlModule {}
