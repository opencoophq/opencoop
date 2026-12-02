jest.mock('../meetings/agenda.service', () => ({
  AgendaService: class AgendaService {},
}));
jest.mock('../meetings/attendance.service', () => ({
  AttendanceService: class AttendanceService {},
}));
jest.mock('../meetings/convocation.service', () => ({
  ConvocationService: class ConvocationService {},
}));
jest.mock('../meetings/meeting-documents.service', () => ({
  MeetingDocumentsService: class MeetingDocumentsService {},
}));
jest.mock('../meetings/meetings.service', () => ({
  MeetingsService: class MeetingsService {},
}));
jest.mock('../meetings/minutes.service', () => ({
  MinutesService: class MinutesService {},
}));
jest.mock('../meetings/proxies.service', () => ({
  ProxiesService: class ProxiesService {},
}));
jest.mock('../meetings/votes.service', () => ({
  VotesService: class VotesService {},
}));

import {
  INestApplication,
  Injectable,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { McpModule, McpTransportType, Tool } from '@rekog/mcp-nest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import { ApiKeyScope } from '@opencoop/database';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service';
import { CoopPermissionsService } from '../../common/utils/coop-permissions';
import { AnalyticsService } from '../admin/analytics.service';
import { ReportsService } from '../admin/reports.service';
import { AuditService } from '../audit/audit.service';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { BillingService } from '../billing/billing.service';
import { CoopsService } from '../coops/coops.service';
import { AudienceService } from '../messages/audience.service';
import { DocumentsService } from '../documents/documents.service';
import { MessagesService } from '../messages/messages.service';
import { PaymentsService } from '../payments/payments.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { ShareTransferService } from '../registrations/share-transfer.service';
import { HouseholdService } from '../shareholders/household.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { McpAuthMiddleware } from './mcp-auth.middleware';
import { McpAuthStore } from './mcp-auth.store';
import { McpToolkit } from './mcp-toolkit';
import { McpAnalyticsTools } from './tools/mcp-analytics.tools';
import { McpCoopTools } from './tools/mcp-coop.tools';
import { McpMessageTools } from './tools/mcp-message.tools';
import { McpMeetingTools } from './tools/mcp-meeting.tools';
import { McpReportTools } from './tools/mcp-report.tools';
import { McpVolunteerTools } from './tools/mcp-volunteer.tools';
import { VolunteersService } from '../volunteers/volunteers.service';
import { McpShareholderTools } from './tools/mcp-shareholder.tools';
import { McpTransactionTools } from './tools/mcp-transaction.tools';
import { McpShareTransferTools } from './tools/mcp-share-transfer.tools';
import { McpChargeCardTools } from './tools/mcp-charge-card.tools';
import { McpFeedbackTools } from './tools/mcp-feedback.tools';
import { McpPlatformTools } from './tools/mcp-platform.tools';
import { PlatformStatsService } from '../system/platform-stats.service';
import { FeedbackService } from './feedback/feedback.service';
import { ChargeCardsAdminService } from '../charge-cards/charge-cards-admin.service';
import { AgendaService } from '../meetings/agenda.service';
import { AttendanceService } from '../meetings/attendance.service';
import { ConvocationService } from '../meetings/convocation.service';
import { MeetingDocumentsService } from '../meetings/meeting-documents.service';
import { MeetingsService } from '../meetings/meetings.service';
import { MinutesService } from '../meetings/minutes.service';
import { ProxiesService } from '../meetings/proxies.service';
import { VotesService } from '../meetings/votes.service';
import { AppUrlService } from '../../common/urls/app-url.service';

jest.mock('../admin/reports.service', () => ({
  ReportsService: class ReportsService {},
}));
jest.mock('../admin/analytics.service', () => ({
  AnalyticsService: class AnalyticsService {},
}));
jest.mock('../audit/audit.service', () => ({
  AuditService: class AuditService {},
}));
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsService {},
}));
jest.mock('../messages/messages.service', () => ({
  MessagesService: class MessagesService {},
}));
jest.mock('../payments/payments.service', () => ({
  PaymentsService: class PaymentsService {},
}));
jest.mock('../coops/coops.service', () => ({
  CoopsService: class CoopsService {},
}));
jest.mock('../registrations/registrations.service', () => ({
  RegistrationsService: class RegistrationsService {},
}));
jest.mock('../registrations/share-transfer.service', () => ({
  ShareTransferService: class ShareTransferService {},
}));
jest.mock('../shareholders/shareholders.service', () => ({
  ShareholdersService: class ShareholdersService {},
}));
jest.mock('../volunteers/volunteers.service', () => ({
  VolunteersService: class VolunteersService {},
}));
jest.mock('../charge-cards/charge-cards-admin.service', () => ({
  ChargeCardsAdminService: class ChargeCardsAdminService {},
}));

const EXISTING_TOOL_NAMES = [
  'get_coop_info',
  'get_coop_stats',
  'list_share_classes',
  'list_projects',
  'get_coop_settings',
  'update_coop_settings',
  'list_shareholders',
  'get_shareholder',
  'create_shareholder',
  'update_shareholder',
  'get_shareholder_minors',
  'search_household_users',
  'link_household',
  'emancipate_shareholder',
  'list_registrations',
  'get_registration',
  'approve_registration',
  'reject_registration',
  'cancel_registration',
  'create_transfer',
  'buy_shares_for_shareholder',
  'sell_shares_for_shareholder',
  'get_payment_details',
  'complete_registration',
  'set_payment_date',
  'add_payment',
  'resend_payment_email',
  'preview_share_transfer',
  'transfer_shares',
  'get_capital_timeline',
  'get_capital_by_project',
  'get_shareholder_growth',
  'get_transaction_summary',
  'get_annual_overview',
  'create_conversation',
  'get_capital_statement',
  'get_shareholder_register',
  'get_dividend_summary',
  'get_project_investment_report',
  'get_shareholders_per_project',
  'get_referral_analytics',
  'list_audit_logs',
  'list_shareholder_documents',
  'generate_certificate',
  'generate_dividend_statement',
  'create_message_draft',
  'update_message_draft',
  'get_message_draft',
  'list_conversations',
  'get_conversation',
  'preview_message_audience',
  'send_message_draft',
  'schedule_message_draft',
  'unschedule_message_draft',
  'reply_to_conversation',
  'create_meeting',
  'list_meetings',
  'get_meeting',
  'update_meeting',
  'delete_meeting',
  'cancel_meeting',
  'add_agenda_item',
  'update_agenda_item',
  'delete_agenda_item',
  'create_proxy',
  'list_proxies',
  'delete_proxy',
  'record_votes',
  'close_resolution',
  'send_convocation',
  'get_convocation_status',
  'preview_convocation',
  'send_convocation_reminder',
  'check_in_attendee',
  'undo_check_in',
  'get_live_attendance',
  'list_attendance',
  'get_minutes',
  'generate_minutes',
  'update_minutes',
  'finalize_minutes',
  'list_meeting_documents',
  'update_meeting_document',
  'delete_meeting_document',
  'get_documents_email_draft',
  'update_documents_email_draft',
  'preview_documents_email',
  'email_meeting_documents',
  'list_rsvp_statuses',
  'list_volunteers',
  'get_volunteer',
  'list_volunteer_interests',
  'update_volunteer',
  'update_volunteer_interests',
  'list_charge_cards',
  'submit_feedback',
  'list_coops_overview',
  'get_platform_stats',
  'get_registration_activity',
];

const apiKeysService = {
  validate: jest.fn(async (rawKey: string) => {
    if (rawKey === 'oc_platform') {
      return {
        userId: 'admin1',
        coopId: null,
        apiKeyId: 'key-platform',
        scope: ApiKeyScope.READ_ONLY,
      };
    }
    const scope =
      rawKey === 'oc_read_only'
        ? ApiKeyScope.READ_ONLY
        : rawKey === 'oc_read_write'
          ? ApiKeyScope.READ_WRITE
          : null;
    return scope ? { userId: 'user1', coopId: 'coop1', apiKeyId: `key-${scope}`, scope } : null;
  }),
};

const prismaService = {
  coop: {
    findUniqueOrThrow: jest.fn(async () => ({ id: 'coop1', name: 'Test Cooperative' })),
  },
  project: { findFirst: jest.fn() },
};

const coopPermissionsService = {
  permissions: jest.fn(async () => ({ canViewPII: true, canManageMessages: true })),
  permissionsWithRole: jest.fn(async () => ({
    permissions: { canViewPII: true, canManageMessages: true },
    role: 'COOP_ADMIN',
  })),
  has: jest.fn(async () => true),
  userRole: jest.fn(async (userId: string) =>
    userId === 'admin1' ? 'SYSTEM_ADMIN' : 'COOP_ADMIN',
  ),
};

const billingService = {
  isReadOnly: jest.fn(async () => false),
};

const shareholdersService = { findAll: jest.fn(), findById: jest.fn(), create: jest.fn() };
const householdService = {
  searchHouseholdCandidates: jest.fn(),
  linkShareholders: jest.fn(),
  unlinkShareholder: jest.fn(),
};
const registrationsService = {
  findAll: jest.fn(),
  findById: jest.fn(),
  approve: jest.fn(),
  reject: jest.fn(),
  cancel: jest.fn(),
  createTransfer: jest.fn(),
  createBuy: jest.fn(),
  createSell: jest.fn(),
  getPaymentDetails: jest.fn(),
  complete: jest.fn(),
  updatePaymentDate: jest.fn(),
  resendPaymentEmail: jest.fn(),
};
const paymentsService = { addPayment: jest.fn() };
const analyticsService = {
  getCapitalTimeline: jest.fn(),
  getCapitalByProject: jest.fn(),
  getShareholderGrowth: jest.fn(),
  getTransactionSummary: jest.fn(),
  getReferralAnalytics: jest.fn(),
};
const reportsService = {
  getAnnualOverview: jest.fn(),
  getCapitalStatement: jest.fn(),
  getShareholderRegister: jest.fn(),
  getDividendSummary: jest.fn(),
  getProjectInvestment: jest.fn(),
  getShareholdersPerProject: jest.fn(),
};
const documentsService = {
  getDocuments: jest.fn(),
  generateCertificate: jest.fn(),
  generateDividendStatement: jest.fn(),
};
const auditService = { findByCoop: jest.fn() };
const messagesService = {
  createConversation: jest.fn(),
  updateDraft: jest.fn(),
  findByIdForAdmin: jest.fn(),
  countRecipients: jest.fn(),
  findAllForCoop: jest.fn(),
  send: jest.fn(),
  schedule: jest.fn(),
  cancelSchedule: jest.fn(),
  addAdminReply: jest.fn(),
};
const coopsService = { getSettings: jest.fn(), update: jest.fn() };
const audienceService = { resolve: jest.fn() };
const meetingsService = {};
const agendaService = {};
const proxiesService = {};
const votesService = {};
const convocationService = {};
const attendanceService = {};
const minutesService = {};
const meetingDocumentsService = {};
const feedbackService = { submit: jest.fn() };
const platformStatsService = {
  listCoopsOverview: jest.fn(async () => [
    { slug: 'alpha', name: 'Alpha Energie', plan: 'PROFESSIONAL', subscriptionStatus: 'ACTIVE' },
    { slug: 'beta', name: 'Beta Wind', plan: 'FREE', subscriptionStatus: 'NONE' },
  ]),
  getPlatformStats: jest.fn(),
  getRegistrationActivity: jest.fn(),
};

@Injectable()
class TestWriteTools {
  constructor(private readonly toolkit: McpToolkit) {}

  @Tool({
    name: 'test_write_scope',
    description: 'Test-only write tool for the MCP HTTP harness.',
    parameters: z.object({ value: z.string() }).strict(),
  })
  async write(params: { value: string }) {
    return this.toolkit.run({ write: true }, params, async (ctx) => ({
      value: params.value,
      scope: ctx.scope,
    }));
  }
}

const toolProviders = [
  McpCoopTools,
  McpShareholderTools,
  McpTransactionTools,
  McpShareTransferTools,
  McpAnalyticsTools,
  McpMessageTools,
  McpMeetingTools,
  McpReportTools,
  McpVolunteerTools,
  McpChargeCardTools,
  McpFeedbackTools,
  McpPlatformTools,
  TestWriteTools,
];

@Module({
  imports: [McpModule.forFeature(toolProviders, 'opencoop-test')],
  providers: [
    McpAuthStore,
    McpToolkit,
    AppUrlService,
    ...toolProviders,
    { provide: PrismaService, useValue: prismaService },
    { provide: CoopPermissionsService, useValue: coopPermissionsService },
    { provide: BillingService, useValue: billingService },
    { provide: ShareholdersService, useValue: shareholdersService },
    { provide: HouseholdService, useValue: householdService },
    { provide: RegistrationsService, useValue: registrationsService },
    {
      provide: ShareTransferService,
      useValue: { previewTransfer: jest.fn(), transferShares: jest.fn() },
    },
    { provide: PaymentsService, useValue: paymentsService },
    { provide: AnalyticsService, useValue: analyticsService },
    { provide: ReportsService, useValue: reportsService },
    { provide: DocumentsService, useValue: documentsService },
    { provide: AuditService, useValue: auditService },
    { provide: MessagesService, useValue: messagesService },
    { provide: CoopsService, useValue: coopsService },
    { provide: AudienceService, useValue: audienceService },
    { provide: MeetingsService, useValue: meetingsService },
    { provide: AgendaService, useValue: agendaService },
    { provide: ProxiesService, useValue: proxiesService },
    { provide: VotesService, useValue: votesService },
    { provide: ConvocationService, useValue: convocationService },
    { provide: AttendanceService, useValue: attendanceService },
    { provide: MinutesService, useValue: minutesService },
    { provide: MeetingDocumentsService, useValue: meetingDocumentsService },
    { provide: VolunteersService, useValue: {} },
    { provide: ChargeCardsAdminService, useValue: { list: jest.fn() } },
    { provide: FeedbackService, useValue: feedbackService },
    { provide: PlatformStatsService, useValue: platformStatsService },
  ],
  exports: [McpAuthStore],
})
class TestMcpToolsModule {}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'opencoop-test',
      version: '1.0.0',
      transport: McpTransportType.STREAMABLE_HTTP,
      capabilities: { tools: {} },
      streamableHttp: {
        statelessMode: true,
        enableJsonResponse: true,
      },
      logging: false,
    }),
    TestMcpToolsModule,
  ],
  providers: [McpAuthMiddleware, { provide: ApiKeysService, useValue: apiKeysService }],
})
class TestMcpModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(McpAuthMiddleware).forRoutes('mcp');
  }
}

interface JsonRpcResponse {
  result?: {
    tools?: Array<{ name: string }>;
    content?: Array<{ type: string; text: string }>;
    isError?: boolean;
    serverInfo?: { name: string };
  };
  error?: { code: number; message: string };
}

describe('MCP HTTP transport', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TestMcpModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  async function postMcp(
    body: Record<string, unknown>,
    apiKey?: string,
  ): Promise<{ status: number; body: JsonRpcResponse }> {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as JsonRpcResponse,
    };
  }

  it('returns 401 without an API key', async () => {
    const response = await postMcp({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    });

    expect(response.status).toBe(401);
  });

  it('initializes over stateless JSON transport', async () => {
    const response = await postMcp(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: {
          protocolVersion: LATEST_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'mcp-e2e', version: '1.0.0' },
        },
      },
      'oc_read_only',
    );

    expect(response.status).toBe(200);
    expect(response.body.error).toBeUndefined();
    expect(response.body.result?.serverInfo?.name).toBe('opencoop-test');
  });

  it('lists every registered tool', async () => {
    const response = await postMcp(
      { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
      'oc_read_only',
    );
    const names = response.body.result?.tools?.map((tool) => tool.name) ?? [];

    expect(response.status).toBe(200);
    expect(response.body.error).toBeUndefined();
    expect(names).toEqual(expect.arrayContaining(EXISTING_TOOL_NAMES));
    expect(names.filter((name) => name !== 'test_write_scope')).toHaveLength(
      EXISTING_TOOL_NAMES.length,
    );
  });

  it('calls an existing tool end-to-end', async () => {
    const response = await postMcp(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_coop_info', arguments: {} },
      },
      'oc_read_only',
    );

    expect(response.status).toBe(200);
    expect(response.body.error).toBeUndefined();
    expect(response.body.result?.isError).not.toBe(true);
    expect(response.body.result?.content?.[0].text).toContain('Test Cooperative');
    expect(prismaService.coop.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'coop1' } }),
    );
  });

  it('lets a read-only key call submit_feedback', async () => {
    feedbackService.submit.mockResolvedValue({
      status: 'disabled',
      message: 'Feedback reporting is not configured on this server.',
    });

    const response = await postMcp(
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'submit_feedback',
          arguments: { kind: 'bug', title: 'Broken', description: 'It fails.' },
        },
      },
      'oc_read_only',
    );

    expect(response.status).toBe(200);
    expect(response.body.error).toBeUndefined();
    expect(JSON.parse(response.body.result?.content?.[0].text ?? '{}')).toEqual({
      status: 'disabled',
      message: 'Feedback reporting is not configured on this server.',
    });
    expect(feedbackService.submit).toHaveBeenCalledWith(
      { kind: 'bug', title: 'Broken', description: 'It fails.' },
      expect.objectContaining({ userId: expect.any(String), scope: 'READ_ONLY' }),
    );
  });

  it('refuses a read-only key and accepts a read-write key for the same write tool', async () => {
    const call = {
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'test_write_scope', arguments: { value: 'saved' } },
    };

    const readOnlyResponse = await postMcp({ ...call, id: 5 }, 'oc_read_only');
    expect(readOnlyResponse.status).toBe(200);
    expect(readOnlyResponse.body.error).toEqual({
      code: -32602,
      message: 'This API key is read-only',
    });

    const readWriteResponse = await postMcp({ ...call, id: 6 }, 'oc_read_write');
    expect(readWriteResponse.status).toBe(200);
    expect(readWriteResponse.body.error).toBeUndefined();
    expect(JSON.parse(readWriteResponse.body.result?.content?.[0].text ?? '{}')).toEqual({
      value: 'saved',
      scope: 'READ_WRITE',
    });
  });
  describe('platform read-only key', () => {
    const call = (id: number, name: string, args: Record<string, unknown>, key: string) =>
      postMcp({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, key);

    it('calls list_coops_overview', async () => {
      const response = await call(10, 'list_coops_overview', {}, 'oc_platform');

      expect(response.status).toBe(200);
      expect(response.body.error).toBeUndefined();
      expect(response.body.result?.isError).not.toBe(true);
      const coops = JSON.parse(response.body.result?.content?.[0].text ?? '[]');
      expect(coops.map((coop: { slug: string }) => coop.slug)).toEqual(['alpha', 'beta']);
      expect(coopPermissionsService.userRole).toHaveBeenCalledWith('admin1');
    });

    it('is refused create_shareholder', async () => {
      const response = await call(
        11,
        'create_shareholder',
        { type: 'INDIVIDUAL', firstName: 'Jan', lastName: 'Peeters', email: 'jan@example.invalid' },
        'oc_platform',
      );

      expect(response.status).toBe(200);
      expect(response.body.error).toEqual({ code: -32602, message: 'This API key is read-only' });
      expect(shareholdersService.create).not.toHaveBeenCalled();
    });

    it('is refused a coop read tool', async () => {
      prismaService.coop.findUniqueOrThrow.mockClear();

      const response = await call(12, 'get_coop_info', {}, 'oc_platform');

      expect(response.body.error).toEqual({
        code: -32602,
        message: 'This tool needs a coop API key. A platform API key can only call platform tools.',
      });
      expect(prismaService.coop.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it('refuses list_coops_overview for a coop key', async () => {
      platformStatsService.listCoopsOverview.mockClear();

      const response = await call(13, 'list_coops_overview', {}, 'oc_read_only');

      expect(response.body.error).toEqual({
        code: -32602,
        message: 'This tool needs a platform API key. A coop API key cannot read other coops.',
      });
      expect(platformStatsService.listCoopsOverview).not.toHaveBeenCalled();
    });
  });
});
