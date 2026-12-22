import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bull';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { apiThrottleLimit } from './throttle-limit';
import { SentryModule, SentryGlobalFilter } from '@sentry/nestjs/setup';
import { McpModule, McpTransportType } from '@rekog/mcp-nest';
import { PrismaModule } from './prisma/prisma.module';
import { AppUrlModule } from './common/urls/app-url.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { CoopsModule } from './modules/coops/coops.module';
import { ShareholdersModule } from './modules/shareholders/shareholders.module';
import { ShareholderNotesModule } from './modules/shareholder-notes/shareholder-notes.module';
import { SharesModule } from './modules/shares/shares.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { RegistrationsModule } from './modules/registrations/registrations.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { BankImportModule } from './modules/bank-import/bank-import.module';
import { DividendsModule } from './modules/dividends/dividends.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EmailModule } from './modules/email/email.module';
import { AdminModule } from './modules/admin/admin.module';
import { SystemModule } from './modules/system/system.module';
import { FeatureRequestsModule } from './modules/feature-requests/feature-requests.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { MigrationRequestsModule } from './modules/migration-requests/migration-requests.module';
import { NewsletterModule } from './modules/newsletter/newsletter.module';
import { BillingModule } from './modules/billing/billing.module';
import { HealthModule } from './modules/health/health.module';
import { AuditModule } from './modules/audit/audit.module';
import { CoopAdminsModule } from './modules/coop-admins/coop-admins.module';
import { AdminNotificationsModule } from './modules/admin-notifications/admin-notifications.module';
import { PontoModule } from './modules/ponto/ponto.module';
import { AudienceSyncModule } from './modules/audience-sync/audience-sync.module';
import { ShareholderStatusModule } from './modules/shareholder-status/shareholder-status.module';
import { RegisterModule } from './modules/register/register.module';
import { ExternalApiModule } from './modules/external-api/external-api.module';
import { ChangelogModule } from './modules/changelog/changelog.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { McpToolsModule } from './modules/mcp/mcp.module';
import { ChargeCardsModule } from './modules/charge-cards/charge-cards.module';
import { VolunteersModule } from './modules/volunteers/volunteers.module';
import { HostsModule } from './modules/hosts/hosts.module';
import { CoopAliasModule } from './modules/custom-domains/coop-alias.module';
import { CustomDomainsModule } from './modules/custom-domains/custom-domains.module';
import { McpAuthMiddleware } from './modules/mcp/mcp-auth.middleware';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from './modules/mcp/feedback/feedback.service';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
    }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: apiThrottleLimit() }]),
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      redis: {
        host: new URL(process.env.REDIS_URL || 'redis://localhost:6379').hostname,
        port: parseInt(
          new URL(process.env.REDIS_URL || 'redis://localhost:6379').port || '6379',
          10,
        ),
      },
      // Retry transient failures (e.g. SMTP blips) and stop unbounded Redis growth.
      // Email jobs are idempotent: the EmailLog row is created before enqueue and
      // updated by id in the processor, so a retry re-sends without duplicating logs.
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: 500,
      },
    }),
    PrismaModule,
    AppUrlModule,
    AuditModule,
    AuthModule,
    UsersModule,
    CoopsModule,
    ShareholdersModule,
    ShareholderNotesModule,
    SharesModule,
    ProjectsModule,
    RegistrationsModule,
    PaymentsModule,
    BankImportModule,
    PontoModule,
    AudienceSyncModule,
    ShareholderStatusModule,
    RegisterModule,
    ChargeCardsModule,
    VolunteersModule,
    CoopAliasModule,
    CustomDomainsModule,
    DividendsModule,
    MeetingsModule,
    DocumentsModule,
    EmailModule,
    AdminModule,
    CoopAdminsModule,
    AdminNotificationsModule,
    SystemModule,
    FeatureRequestsModule,
    UploadsModule,
    MigrationRequestsModule,
    NewsletterModule,
    BillingModule,
    HealthModule,
    HostsModule,
    McpModule.forRoot({
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
      instructions:
        "OpenCoop admin API — query your cooperative's shareholders, transactions, analytics, and more. Authenticated via API key.",
      transport: McpTransportType.STREAMABLE_HTTP,
      capabilities: {
        tools: {},
      },
      streamableHttp: {
        statelessMode: true,
        enableJsonResponse: true,
      },
    }),
    ExternalApiModule,
    ChangelogModule,
    ApiKeysModule,
    McpToolsModule,
  ],
  providers: [
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpAuthMiddleware).forRoutes('mcp');
  }
}
