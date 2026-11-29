import { Injectable } from '@nestjs/common';
import { Tool } from '@rekog/mcp-nest';
import { z } from 'zod';
import { VotingCapBasis } from '@opencoop/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { AnalyticsService } from '../../admin/analytics.service';
import { CoopsService } from '../../coops/coops.service';
import { UpdateCoopSettingsDto } from '../../coops/dto/mcp-update-coop-settings.dto';
import { VOLUNTEER_INTEREST_TAG } from '../../volunteers/volunteer-record';
import { McpToolkit } from '../mcp-toolkit';

const safeVolunteerInterest = z
  .string()
  .max(40)
  .regex(
    VOLUNTEER_INTEREST_TAG,
    'Interest tags may contain letters, numbers, spaces, underscores, slashes and hyphens only',
  );

export const updateCoopSettingsParameters = z
  .object({
    name: z.string().max(100).optional(),
    requiresApproval: z.boolean().optional(),
    minimumHoldingPeriod: z.number().int().min(0).optional(),
    legalForm: z.string().optional(),
    foundedDate: z.string().optional(),
    certificateSignatory: z.string().optional(),
    coopPhone: z.string().optional(),
    coopWebsite: z.string().optional(),
    vatNumber: z.string().optional(),
    coopAddress: z.record(z.string(), z.string()).nullable().optional(),
    volunteerInterests: z
      .array(safeVolunteerInterest)
      .max(20)
      .optional()
      .describe(
        'Ordered sign-up interest tags for this coop. Empty restores the defaults (flyers, stands, workshops, technical, admin) and does not add board. Known translated tags: flyers, stands, workshops, technical, admin, board.',
      ),
    votingCapEnabled: z
      .boolean()
      .optional()
      .describe(
        'Statutory voting cap at the general meeting. Turning it on needs the formal share register (409 otherwise).',
      ),
    votingCapPercent: z
      .number()
      .positive()
      .max(100)
      .multipleOf(0.01)
      .optional()
      .describe('The voting cap in percent of the votes: more than 0, at most 100.'),
    votingCapBasis: z
      .nativeEnum(VotingCapBasis)
      .optional()
      .describe('Denominator of the cap: votes present or represented, or all votes.'),
    votingCapIncludesProxies: z
      .boolean()
      .optional()
      .describe("Count proxy votes together with the holder's own votes for the cap."),
    suspendVotesOnUnpaidCall: z
      .boolean()
      .optional()
      .describe(
        'Art. 6:41 WVV: no vote on voting shares with an unpaid contribution. Needs the formal share register (409 otherwise).',
      ),
  })
  .strict();

type UpdateCoopSettingsParams = z.infer<typeof updateCoopSettingsParameters>;

@Injectable()
export class McpCoopTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analyticsService: AnalyticsService,
    private readonly coopsService: CoopsService,
    private readonly toolkit: McpToolkit,
  ) {}

  // Mirrors GET admin/coops/:coopId
  @Tool({
    name: 'get_coop_info',
    description:
      'Get cooperative details: name, slug, bank info, address, branding channels, and settings.',
    parameters: z.object({}).strict(),
  })
  async getCoopInfo() {
    return this.toolkit.run({}, undefined, async (ctx) =>
      this.prisma.coop.findUniqueOrThrow({
        where: { id: ctx.coopId },
        select: {
          id: true,
          name: true,
          slug: true,
          bankName: true,
          bankIban: true,
          bankBic: true,
          coopAddress: true,
          coopPhone: true,
          coopEmail: true,
          coopWebsite: true,
          legalForm: true,
          foundedDate: true,
          logoUrl: true,
          vatNumber: true,
          requiresApproval: true,
          minimumHoldingPeriod: true,
          channels: {
            where: { active: true },
            select: {
              id: true,
              slug: true,
              name: true,
              description: true,
              logoUrl: true,
              primaryColor: true,
              secondaryColor: true,
              isDefault: true,
            },
          },
        },
      }),
    );
  }

  // Mirrors GET admin/coops/:coopId/stats
  @Tool({
    name: 'get_coop_stats',
    description:
      'Get high-level cooperative statistics: total/active/pending shareholders, pending registrations, unmatched bank transactions, and total capital.',
    parameters: z.object({}).strict(),
  })
  async getCoopStats() {
    return this.toolkit.run({}, undefined, async (ctx) => {
      const [
        totalShareholders,
        activeShareholders,
        pendingShareholders,
        pendingRegistrations,
        unmatchedBankTransactions,
        capitalResult,
      ] = await Promise.all([
        this.prisma.shareholder.count({ where: { coopId: ctx.coopId } }),
        this.prisma.shareholder.count({ where: { coopId: ctx.coopId, status: 'ACTIVE' } }),
        this.prisma.shareholder.count({ where: { coopId: ctx.coopId, status: 'PENDING' } }),
        this.prisma.registration.count({ where: { coopId: ctx.coopId, status: 'PENDING' } }),
        this.prisma.bankTransaction.count({
          where: { coopId: ctx.coopId, matchStatus: 'UNMATCHED' },
        }),
        this.prisma.$queryRaw<[{ total: string }]>`
          SELECT COALESCE(SUM(
            CASE WHEN r."type" = 'BUY' THEN p."amount" ELSE -p."amount" END
          ), 0)::text as total
          FROM payments p
          JOIN registrations r ON r.id = p."registrationId"
          WHERE r."coopId" = ${ctx.coopId}
          AND r."status" IN ('ACTIVE', 'COMPLETED')
        `,
      ]);

      return {
        totalShareholders,
        activeShareholders,
        pendingShareholders,
        pendingRegistrations,
        unmatchedBankTransactions,
        totalCapital: Number(capitalResult[0].total),
      };
    });
  }

  // Mirrors GET admin/coops/:coopId/share-classes
  @Tool({
    name: 'list_share_classes',
    description:
      'List all share classes for the cooperative with their name, code, price per share, and active status.',
    parameters: z.object({}).strict(),
  })
  async listShareClasses() {
    return this.toolkit.run({ permission: 'canManageShareClasses' }, undefined, async (ctx) =>
      this.prisma.shareClass.findMany({
        where: { coopId: ctx.coopId },
        orderBy: { name: 'asc' },
      }),
    );
  }

  // Mirrors GET admin/coops/:coopId/projects
  @Tool({
    name: 'list_projects',
    description:
      'List all projects for the cooperative with the number of shares sold per project.',
    parameters: z.object({}).strict(),
  })
  async listProjects() {
    return this.toolkit.run({ permission: 'canManageProjects' }, undefined, async (ctx) => {
      const [projects, capitalByProject] = await Promise.all([
        this.prisma.project.findMany({
          where: { coopId: ctx.coopId },
          orderBy: { name: 'asc' },
        }),
        this.analyticsService.getCapitalByProject(ctx.coopId),
      ]);

      const sharesByProject = new Map(
        capitalByProject
          .filter((project) => project.projectId !== null)
          .map((project) => [project.projectId as string, project.shareCount]),
      );

      return projects.map((project) => ({
        ...project,
        sharesSold: sharesByProject.get(project.id) ?? 0,
      }));
    });
  }

  // Mirrors GET admin/coops/:coopId/settings
  @Tool({
    name: 'get_coop_settings',
    description: 'Get cooperative settings without SMTP, Graph, or Brevo credentials.',
    parameters: z.object({}).strict(),
  })
  async getCoopSettings() {
    return this.toolkit.run({ permission: 'canManageSettings' }, undefined, async (ctx) =>
      this.coopsService.getSettings(ctx.coopId),
    );
  }

  // Mirrors PUT admin/coops/:coopId/settings
  @Tool({
    name: 'update_coop_settings',
    description:
      'Update general cooperative settings, including volunteerInterests (the ordered sign-up tags for this coop) and the statutory voting rules (votingCap*, suspendVotesOnUnpaidCall). Bank details, email transport, reply-to address, audience sync, and other integrations can only be changed in the dashboard.',
    parameters: updateCoopSettingsParameters,
  })
  async updateCoopSettings(params: UpdateCoopSettingsParams) {
    return this.toolkit.run(
      { permission: 'canManageSettings', write: true, dto: UpdateCoopSettingsDto },
      params,
      async (ctx, dto) => {
        await this.coopsService.update(
          ctx.coopId,
          dto,
          ctx.audit.userId,
          ctx.audit.ip,
          ctx.audit.userAgent,
        );
        return this.coopsService.getSettings(ctx.coopId);
      },
    );
  }
}
