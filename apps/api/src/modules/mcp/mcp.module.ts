import { Module } from '@nestjs/common';
import { McpModule } from '@rekog/mcp-nest';
import { McpAuthStore } from './mcp-auth.store';
import { McpCoopTools } from './tools/mcp-coop.tools';
import { McpShareholderTools } from './tools/mcp-shareholder.tools';
import { McpTransactionTools } from './tools/mcp-transaction.tools';
import { McpAnalyticsTools } from './tools/mcp-analytics.tools';
import { McpMessageTools } from './tools/mcp-message.tools';
import { McpBankTools } from './tools/mcp-bank.tools';
import { McpDividendTools } from './tools/mcp-dividend.tools';
import { McpCatalogTools } from './tools/mcp-catalog.tools';
import { McpMeetingTools } from './tools/mcp-meeting.tools';
import { McpReportTools } from './tools/mcp-report.tools';
import { McpVolunteerTools } from './tools/mcp-volunteer.tools';
import { McpShareTransferTools } from './tools/mcp-share-transfer.tools';
import { McpChargeCardTools } from './tools/mcp-charge-card.tools';
import { McpFeedbackTools } from './tools/mcp-feedback.tools';
import { McpPlatformTools } from './tools/mcp-platform.tools';
import { McpShareholderNoteTools } from './tools/mcp-shareholder-note.tools';
import { FeedbackService } from './feedback/feedback.service';
import {
  FEEDBACK_COUNTER_STORE,
  FeedbackRateLimiter,
  RedisFeedbackCounterStore,
} from './feedback/feedback-rate-limiter';
import { GitHubFeedbackClient } from './feedback/github-feedback.client';
import { ShareholdersModule } from '../shareholders/shareholders.module';
import { RegistrationsModule } from '../registrations/registrations.module';
import { AdminModule } from '../admin/admin.module';
import { MessagesModule } from '../messages/messages.module';
import { SharesModule } from '../shares/shares.module';
import { ProjectsModule } from '../projects/projects.module';
import { ChannelsModule } from '../channels/channels.module';
import { CoopsModule } from '../coops/coops.module';
import { DocumentsModule } from '../documents/documents.module';
import { AuditModule } from '../audit/audit.module';
import { CoopPermissionsService } from '../../common/utils/coop-permissions';
import { BillingModule } from '../billing/billing.module';
import { BankImportModule } from '../bank-import/bank-import.module';
import { DividendsModule } from '../dividends/dividends.module';
import { PaymentsModule } from '../payments/payments.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { VolunteersModule } from '../volunteers/volunteers.module';
import { ChargeCardsModule } from '../charge-cards/charge-cards.module';
import { SystemModule } from '../system/system.module';
import { ShareholderNotesModule } from '../shareholder-notes/shareholder-notes.module';
import { McpToolkit } from './mcp-toolkit';

@Module({
  imports: [
    McpModule.forFeature(
      [
        McpCoopTools,
        McpShareholderTools,
        McpTransactionTools,
        McpAnalyticsTools,
        McpMessageTools,
        McpBankTools,
        McpDividendTools,
        McpCatalogTools,
        McpMeetingTools,
        McpReportTools,
        McpVolunteerTools,
        McpShareTransferTools,
        McpChargeCardTools,
        McpFeedbackTools,
        McpPlatformTools,
        McpShareholderNoteTools,
      ],
      'opencoop',
    ),
    ShareholdersModule,
    RegistrationsModule,
    AdminModule,
    MessagesModule,
    SharesModule,
    ProjectsModule,
    ChannelsModule,
    CoopsModule,
    DocumentsModule,
    AuditModule,
    BillingModule,
    BankImportModule,
    DividendsModule,
    PaymentsModule,
    MeetingsModule,
    VolunteersModule,
    ChargeCardsModule,
    SystemModule,
    ShareholderNotesModule,
  ],
  providers: [
    McpAuthStore,
    McpCoopTools,
    McpShareholderTools,
    McpTransactionTools,
    McpAnalyticsTools,
    McpMessageTools,
    McpBankTools,
    McpDividendTools,
    McpCatalogTools,
    McpMeetingTools,
    McpReportTools,
    McpVolunteerTools,
    McpShareTransferTools,
    McpChargeCardTools,
    McpFeedbackTools,
    McpPlatformTools,
    McpShareholderNoteTools,
    FeedbackService,
    FeedbackRateLimiter,
    GitHubFeedbackClient,
    { provide: FEEDBACK_COUNTER_STORE, useClass: RedisFeedbackCounterStore },
    CoopPermissionsService,
    McpToolkit,
  ],
  exports: [McpAuthStore, McpToolkit],
})
export class McpToolsModule {}
