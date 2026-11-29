import { Module, forwardRef } from '@nestjs/common';
import { RegistrationsService } from './registrations.service';
import { ShareTransferService } from './share-transfer.service';
import { DocumentsModule } from '../documents/documents.module';
import { EmailModule } from '../email/email.module';
import { AdminNotificationsModule } from '../admin-notifications/admin-notifications.module';
import { ShareholderStatusModule } from '../shareholder-status/shareholder-status.module';
import { OgmModule } from '../ogm/ogm.module';
import { RegisterModule } from '../register/register.module';

@Module({
  imports: [
    forwardRef(() => DocumentsModule),
    EmailModule,
    AdminNotificationsModule,
    ShareholderStatusModule,
    OgmModule,
    RegisterModule,
  ],
  providers: [RegistrationsService, ShareTransferService],
  exports: [RegistrationsService, ShareTransferService],
})
export class RegistrationsModule {}
