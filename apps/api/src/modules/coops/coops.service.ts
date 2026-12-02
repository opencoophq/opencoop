import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCoopDto } from './dto/create-coop.dto';
import { UpdateCoopDto } from './dto/update-coop.dto';
import { UpdateBrandingDto } from './dto/update-branding.dto';
import { PublicRegisterDto } from './dto/public-register.dto';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { getAudienceProvider } from '../audience-sync/audience-provider.factory';
import { enqueueReconcileAll } from '../audience-sync/audience-sync.queue';
import { encryptField } from '../../common/crypto/field-encryption';
import { encryptStoredSecret } from '../../common/crypto/stored-secret';
import { PRIVACY_VERSION } from '@opencoop/shared';
import { sanitizeInterestTags } from '../volunteers/volunteer-record';
import { countryFromAddress } from '../email/coop-signup-notice';
import { assertCanBuyForShareholder } from '../shareholders/shareholder-access';
import { refusePublicSignupIfLapsed } from '../billing/signup-grace';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { changesBrandColors } from '../billing/brand-colors';
import * as Sentry from '@sentry/nestjs';
import sharp from 'sharp';
import * as path from 'path';
import * as fs from 'fs';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { recordSlug } from '../custom-domains/slug-history';
import { effectiveHideBranding } from './hide-branding';
import { isProEntitled, PRO_ENTITLEMENT_SELECT } from '../custom-domains/pro-entitlement';

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const LOGO_MAX_SIZE = 512;
const LOGO_QUALITY = 80;

/**
 * The admin settings shape: the only coop columns the settings, create and update
 * responses return. Credentials (smtpPass, graphClientSecret, brevoApiKey), the API
 * key hash and the internal custom/sender domain state are not in it.
 */
export const COOP_SETTINGS_SELECT = {
  id: true,
  name: true,
  slug: true,
  // Read-only here: only a system admin changes it (PUT /system/coops/:id).
  country: true,
  requiresApproval: true,
  minimumHoldingPeriod: true,
  bankName: true,
  bankIban: true,
  bankBic: true,
  emailEnabled: true,
  pontoEnabled: true,
  autoMatchPayments: true,
  ecoPowerEnabled: true,
  ecoPowerMinThresholdType: true,
  ecoPowerMinThreshold: true,
  chargeCardsEnabled: true,
  volunteersEnabled: true,
  formalRegisterEnabled: true,
  volunteerInterests: true,
  chargeCardFee: true,
  chargeCardReplacementFee: true,
  chargeCardVatRate: true,
  apiKeyPrefix: true,
  emailProvider: true,
  smtpHost: true,
  smtpPort: true,
  smtpUser: true,
  smtpFrom: true,
  graphClientId: true,
  graphTenantId: true,
  graphFromEmail: true,
  senderDomain: true,
  senderFromAddress: true,
  senderFromName: true,
  senderDomainStatus: true,
  senderDomainCheckedAt: true,
  senderDomainRecords: true,
  senderDomainError: true,
  // Secrets (smtpPass, graphClientSecret, brevoApiKey) intentionally excluded
  emailAudienceProvider: true,
  brevoMembersListId: true,
  brevoResignedListId: true,
  brevoProspectsListId: true,
  brevoLastSyncAt: true,
  brevoLastSyncStatus: true,
  // Coop info
  legalForm: true,
  foundedDate: true,
  certificateSignatory: true,
  certificateSignatureUrl: true,
  coopAddress: true,
  coopPhone: true,
  coopEmail: true,
  coopWebsite: true,
  vatNumber: true,
  // Plan and billing standing gate hideBranding (Professional only).
  ...PRO_ENTITLEMENT_SELECT,
  hideBranding: true,
} satisfies Prisma.CoopSelect;

@Injectable()
export class CoopsService {
  private readonly logger = new Logger(CoopsService.name);

  constructor(
    private prisma: PrismaService,
    private shareholdersService: ShareholdersService,
    private registrationsService: RegistrationsService,
    private auditService: AuditService,
    private emailService: EmailService,
    @InjectQueue('audience-sync') private readonly audienceQueue: Queue,
    private planLimits: PlanLimitsService,
  ) {}

  async findAll() {
    const coops = await this.prisma.coop.findMany({
      select: {
        id: true,
        slug: true,
        name: true,
        emailEnabled: true,
        pontoEnabled: true,
        country: true,
        plan: true,
        trialEndsAt: true,
        reverseChargeRequestedVat: true,
        reverseChargeRequestedAt: true,
        reverseChargeApprovedVat: true,
        reverseChargeApprovedAt: true,
        reverseChargeApprovedById: true,
        createdAt: true,
        channels: {
          where: { isDefault: true },
          select: {
            logoUrl: true,
            primaryColor: true,
            secondaryColor: true,
          },
          take: 1,
        },
        _count: {
          select: {
            shareholders: true,
          },
        },
        registrations: {
          where: { type: { in: ['BUY', 'SELL'] }, status: { in: ['ACTIVE', 'COMPLETED'] } },
          select: {
            type: true,
            quantity: true,
            pricePerShare: true,
            payments: {
              select: { amount: true },
            },
          },
        },
        subscription: {
          select: {
            status: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return coops.map((coop) => {
      const totalCapital = coop.registrations.reduce((sum, reg) => {
        const totalPaid = reg.payments.reduce((s, p) => s + Number(p.amount), 0);
        return sum + (reg.type === 'BUY' ? totalPaid : -totalPaid);
      }, 0);

      const defaultChannel = coop.channels[0];
      return {
        id: coop.id,
        slug: coop.slug,
        name: coop.name,
        logoUrl: defaultChannel?.logoUrl ?? null,
        primaryColor: defaultChannel?.primaryColor ?? '#1e40af',
        secondaryColor: defaultChannel?.secondaryColor ?? '#3b82f6',
        emailEnabled: coop.emailEnabled,
        pontoEnabled: coop.pontoEnabled,
        country: coop.country,
        plan: coop.plan,
        trialEndsAt: coop.trialEndsAt,
        reverseChargeRequestedVat: coop.reverseChargeRequestedVat,
        reverseChargeRequestedAt: coop.reverseChargeRequestedAt,
        reverseChargeApprovedVat: coop.reverseChargeApprovedVat,
        reverseChargeApprovedAt: coop.reverseChargeApprovedAt,
        reverseChargeApprovedById: coop.reverseChargeApprovedById,
        subscriptionStatus: coop.subscription?.status ?? null,
        createdAt: coop.createdAt,
        shareholdersCount: coop._count.shareholders,
        totalCapital,
      };
    });
  }

  async findBySlug(slug: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { slug },
      include: {
        shareClasses: {
          where: { isActive: true },
          orderBy: { code: 'asc' },
        },
        projects: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
        },
      },
    });

    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    return coop;
  }

  async getPublicInfo(slug: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { slug },
      select: {
        id: true,
        slug: true,
        name: true,
        bankName: true,
        bankIban: true,
        bankBic: true,
        // Read only to compute the effective hideBranding; never returned.
        ...PRO_ENTITLEMENT_SELECT,
        hideBranding: true,
        channels: {
          where: { isDefault: true },
          select: {
            logoUrl: true,
            primaryColor: true,
            secondaryColor: true,
            termsUrl: true,
          },
          take: 1,
        },
        shareClasses: {
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            code: true,
            pricePerShare: true,
            minShares: true,
            maxShares: true,
            hasVotingRights: true,
          },
          orderBy: { code: 'asc' },
        },
        projects: {
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            description: true,
            targetShares: true,
          },
          orderBy: { name: 'asc' },
        },
      },
    });

    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    const ch = coop.channels[0];
    return {
      id: coop.id,
      slug: coop.slug,
      name: coop.name,
      logoUrl: ch?.logoUrl ?? null,
      primaryColor: ch?.primaryColor ?? '#1e40af',
      secondaryColor: ch?.secondaryColor ?? '#3b82f6',
      bankName: coop.bankName,
      bankIban: coop.bankIban,
      bankBic: coop.bankBic,
      termsUrl: ch?.termsUrl ?? null,
      shareClasses: coop.shareClasses,
      projects: coop.projects,
      hideBranding: effectiveHideBranding(coop),
    };
  }

  async getPublicProjects(slug: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { slug },
      select: {
        id: true,
        projects: {
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            type: true,
            capacityKw: true,
            targetShares: true,
            isActive: true,
          },
          orderBy: { name: 'asc' },
        },
      },
    });

    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    const projectIds = coop.projects.map((p) => p.id);

    const regStats = await this.prisma.registration.groupBy({
      by: ['projectId'],
      where: {
        projectId: { in: projectIds },
        type: 'BUY',
        status: { in: ['PENDING_PAYMENT', 'ACTIVE', 'COMPLETED'] },
      },
      _sum: { quantity: true },
    });

    // Get distinct shareholder counts per project
    const shareholderCounts = await Promise.all(
      projectIds.map(async (projectId) => {
        const count = await this.prisma.registration.findMany({
          where: {
            projectId,
            type: 'BUY',
            status: { in: ['PENDING_PAYMENT', 'ACTIVE', 'COMPLETED'] },
          },
          select: { shareholderId: true },
          distinct: ['shareholderId'],
        });
        return { projectId, count: count.length };
      }),
    );

    // Get capital raised per project (sum of payments)
    const capitalByProject = await Promise.all(
      projectIds.map(async (projectId) => {
        const registrations = await this.prisma.registration.findMany({
          where: {
            projectId,
            type: 'BUY',
            status: { in: ['PENDING_PAYMENT', 'ACTIVE', 'COMPLETED'] },
          },
          include: { payments: { select: { amount: true } } },
        });
        const capital = registrations.reduce(
          (sum, reg) => sum + reg.payments.reduce((s, p) => s + Number(p.amount), 0),
          0,
        );
        return { projectId, capital };
      }),
    );

    const statsMap = new Map(regStats.map((s) => [s.projectId, s]));
    const shareholderMap = new Map(shareholderCounts.map((s) => [s.projectId, s.count]));
    const capitalMap = new Map(capitalByProject.map((c) => [c.projectId, c.capital]));

    return coop.projects.map((project) => {
      const stats = statsMap.get(project.id);
      return {
        id: project.id,
        name: project.name,
        type: project.type,
        capacityKw: project.capacityKw?.toNumber() ?? null,
        targetShares: project.targetShares,
        sharesSold: stats?._sum.quantity ?? 0,
        capitalRaised: capitalMap.get(project.id) ?? 0,
        shareholderCount: shareholderMap.get(project.id) ?? 0,
        isActive: project.isActive,
      };
    });
  }

  async getPublicStats(slug: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    const coopId = coop.id;

    // Query all confirmed registrations (BUY and SELL) to compute net capital
    const registrations = await this.prisma.registration.findMany({
      where: { coopId, type: { in: ['BUY', 'SELL'] }, status: { in: ['ACTIVE', 'COMPLETED'] } },
      select: {
        type: true,
        shareholderId: true,
        quantity: true,
        pricePerShare: true,
        payments: { select: { amount: true } },
      },
    });

    const buyRegistrations = registrations.filter((r) => r.type === 'BUY');
    const sellRegistrations = registrations.filter((r) => r.type === 'SELL');

    const uniqueShareholders = new Set(buyRegistrations.map((r) => r.shareholderId)).size;

    const totalBuyCapital = buyRegistrations.reduce(
      (sum, r) => sum + r.payments.reduce((s, p) => s + Number(p.amount), 0),
      0,
    );
    const totalSellCapital = sellRegistrations.reduce(
      (sum, r) => sum + r.payments.reduce((s, p) => s + Number(p.amount), 0),
      0,
    );
    const totalCapital = totalBuyCapital - totalSellCapital;

    const boughtShares = buyRegistrations.reduce((sum, r) => {
      const totalPaid = r.payments.reduce((s, p) => s + Number(p.amount), 0);
      const pricePerShare = Number(r.pricePerShare);
      return (
        sum + (pricePerShare > 0 ? Math.min(Math.floor(totalPaid / pricePerShare), r.quantity) : 0)
      );
    }, 0);
    const soldShares = sellRegistrations.reduce((sum, r) => sum + r.quantity, 0);
    const totalShares = boughtShares - soldShares;

    const projectCount = await this.prisma.project.count({
      where: { coopId, isActive: true },
    });

    return {
      shareholderCount: uniqueShareholders,
      totalCapital,
      totalShares,
      projectCount,
    };
  }

  async triggerAudienceSync(coopId: string) {
    return enqueueReconcileAll(this.audienceQueue, coopId, 'manual');
  }

  async testAudienceConnection(coopId: string) {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId } });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return getAudienceProvider(coop).verifyConnection();
  }

  async listAudienceLists(coopId: string) {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId } });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return getAudienceProvider(coop).listLists();
  }

  async getSettings(id: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id },
      select: COOP_SETTINGS_SELECT,
    });

    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    // The billing columns are read only to decide the entitlement. The settings
    // shape keeps the keys it had before (plan included).
    const { billingMode, trialEndsAt, subscription, ...settings } = coop;
    return {
      ...settings,
      hideBrandingEffective: effectiveHideBranding(coop),
      hideBrandingAllowed: isProEntitled({
        plan: coop.plan,
        billingMode,
        trialEndsAt,
        subscription,
      }),
    };
  }

  async create(
    createCoopDto: CreateCoopDto,
    actor?: { id?: string; email?: string; ip?: string; userAgent?: string },
  ) {
    // Check if slug is already in use
    const existingSlug = await this.prisma.coop.findUnique({
      where: { slug: createCoopDto.slug },
    });

    if (existingSlug) {
      throw new ConflictException('Slug already in use');
    }

    // Auto-generate a unique OGM prefix
    const ogmPrefix = await this.generateUniqueOgmPrefix();

    const coop = await this.prisma.$transaction(async (tx) => {
      const created = await tx.coop.create({
        data: {
          ...createCoopDto,
          ogmPrefix,
          // No history yet, so the register is complete from the start: no backfill.
          registerInitialisedAt: new Date(),
        },
      });

      // Slugs are never released: the history row makes this one permanent.
      await recordSlug(tx, created.id, created.slug);

      // Create default channel for the new coop
      await tx.channel.create({
        data: {
          coopId: created.id,
          slug: 'default',
          name: created.name,
          isDefault: true,
        },
      });

      return created;
    });

    await this.auditService.log({
      coopId: coop.id,
      entity: 'Coop',
      entityId: coop.id,
      action: 'CREATE',
      changes: [
        { field: 'name', oldValue: null, newValue: coop.name },
        { field: 'slug', oldValue: null, newValue: coop.slug },
        { field: 'country', oldValue: null, newValue: coop.country },
        { field: 'plan', oldValue: null, newValue: coop.plan },
        { field: 'source', oldValue: null, newValue: 'superadmin' },
      ],
      actorId: actor?.id,
      ipAddress: actor?.ip,
      userAgent: actor?.userAgent,
    });

    try {
      this.emailService.notifyCoopCreated({
        coopId: coop.id,
        name: coop.name,
        slug: coop.slug,
        plan: coop.plan,
        legalForm: coop.legalForm,
        country: countryFromAddress(coop.coopAddress),
        adminEmail: null,
        language: null,
        createdAt: coop.createdAt,
        source: 'superadmin',
        createdByEmail: actor?.email,
      });
    } catch (err) {
      this.logger.error(
        `Failed to send coop signup notification: ${(err as Error)?.message ?? err}`,
      );
      Sentry.captureException(err);
    }

    // Explicit allowlist: the admin settings shape, never the whole row.
    return this.getSettings(coop.id);
  }

  async generateUniqueOgmPrefix(): Promise<string> {
    // Find the highest existing prefix and increment
    const coops = await this.prisma.coop.findMany({
      select: { ogmPrefix: true },
      orderBy: { ogmPrefix: 'desc' },
      take: 1,
    });

    if (coops.length === 0) {
      return '001';
    }

    const lastPrefix = parseInt(coops[0].ogmPrefix, 10);
    const nextPrefix = lastPrefix + 1;

    // Ensure it stays within 3 digits (max 999)
    if (nextPrefix > 999) {
      throw new ConflictException('Maximum number of cooperatives reached');
    }

    return nextPrefix.toString().padStart(3, '0');
  }

  async update(
    id: string,
    updateCoopDto: UpdateCoopDto,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    const coop = await this.prisma.coop.findUnique({
      where: { id },
      // isProEntitled (hideBranding below) reads the subscription status.
      include: { subscription: { select: { status: true, lapsedAt: true } } },
    });
    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    // An existing coop's register starts with the explicit backfill, which sets
    // registerInitialisedAt. Showing the register screens before that would show an
    // incomplete register, so refuse the whole save. The marker is never cleared.
    if (
      updateCoopDto.formalRegisterEnabled === true &&
      !coop.formalRegisterEnabled &&
      !coop.registerInitialisedAt
    ) {
      throw new ConflictException('Register not initialised for this coop; run the backfill first');
    }

    // Hiding OpenCoop branding needs the Professional entitlement
    // (isProEntitled: plan and billing standing). Turning it off is always
    // allowed. A downgraded or lapsed coop keeps its stored true (it has no
    // effect then), so re-sending that unchanged value with the rest of the
    // form is not refused; only switching it on is.
    if (updateCoopDto.hideBranding === true && coop.hideBranding !== true && !isProEntitled(coop)) {
      throw new ForbiddenException('Hiding OpenCoop branding requires the Professional plan');
    }

    const data: Record<string, unknown> = { ...updateCoopDto };
    if (Array.isArray(data.volunteerInterests)) {
      data.volunteerInterests = sanitizeInterestTags(data.volunteerInterests as string[]);
    }

    // Don't overwrite secrets with empty strings. Non-empty mail secrets are
    // encrypted at rest; blank means "leave the stored value alone".
    if (!data.smtpPass) delete data.smtpPass;
    else data.smtpPass = encryptStoredSecret(data.smtpPass as string);
    if (!data.graphClientSecret) delete data.graphClientSecret;
    else data.graphClientSecret = encryptStoredSecret(data.graphClientSecret as string);
    if (!data.brevoApiKey) delete data.brevoApiKey;
    else data.brevoApiKey = encryptField(data.brevoApiKey as string);

    // Sender-domain status is written only by SenderDomainService after Brevo
    // answers. A settings save must not be able to mark a domain verified.
    for (const field of [
      'senderDomain',
      'senderFromAddress',
      'senderFromName',
      'senderDomainStatus',
      'senderDomainCheckedAt',
      'senderDomainRecords',
      'senderDomainError',
      'senderDomainProofToken',
      'senderDomainProofAt',
      'senderDomainRevision',
      // Custom domain and alias columns: only CustomDomainService and
      // CoopAliasService write them, with their own checks.
      'customDomain',
      'customDomainStatus',
      'customDomainCheckedAt',
      'customDomainProofToken',
      'customDomainCfId',
      'customDomainFailureReason',
      'customDomainRevision',
      'customDomainPendingSince',
      'aliasEnabled',
    ]) {
      delete data[field];
    }

    // When switching to platform (null), clear all custom email fields
    if (data.emailProvider === null) {
      data.smtpHost = null;
      data.smtpPort = null;
      data.smtpUser = null;
      data.smtpPass = null;
      data.smtpFrom = null;
      data.graphClientId = null;
      data.graphClientSecret = null;
      data.graphTenantId = null;
      data.graphFromEmail = null;
    }

    const changes = this.auditService.diff(coop as Record<string, unknown>, data);

    await this.prisma.coop.update({
      where: { id },
      data,
      select: { id: true },
    });

    if (changes.length > 0) {
      await this.auditService.log({
        coopId: id,
        entity: 'Coop',
        entityId: id,
        action: 'UPDATE',
        changes,
        actorId,
        ipAddress: ip,
        userAgent,
      });
    }

    // Explicit allowlist: the admin settings shape, never the whole row.
    return this.getSettings(id);
  }

  async updateBranding(
    id: string,
    updateBrandingDto: UpdateBrandingDto,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    const channel = await this.prisma.channel.findFirst({
      where: { coopId: id, isDefault: true },
    });
    if (!channel) throw new NotFoundException('Default channel not found');

    // Own colors are a Professional feature (EE-75). Re-saving the stored colors stays allowed.
    if (changesBrandColors(channel, updateBrandingDto)) {
      await this.planLimits.assertFeature(id, 'branding');
    }

    const changes = this.auditService.diff(
      { primaryColor: channel.primaryColor, secondaryColor: channel.secondaryColor },
      updateBrandingDto as Record<string, unknown>,
    );

    const updated = await this.prisma.channel.update({
      where: { id: channel.id },
      data: updateBrandingDto,
    });

    if (changes.length > 0) {
      await this.auditService.log({
        coopId: id,
        entity: 'Channel',
        entityId: channel.id,
        action: 'UPDATE',
        changes,
        actorId,
        ipAddress: ip,
        userAgent,
      });
    }

    return updated;
  }

  async uploadLogo(
    coopId: string,
    file: Express.Multer.File,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ logoUrl: string }> {
    // Own logo is a Professional feature (EE-75). Removing a logo stays allowed.
    await this.planLimits.assertFeature(coopId, 'branding');

    const channel = await this.prisma.channel.findFirst({
      where: { coopId, isDefault: true },
    });
    if (!channel) throw new NotFoundException('Default channel not found');

    if (!file || !file.buffer) {
      throw new BadRequestException('No file provided');
    }

    const allowedMimeTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/svg+xml',
    ];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type. Allowed: JPEG, PNG, WebP, GIF, SVG');
    }

    const dir = path.join(UPLOAD_DIR, 'logos');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const filename = `${channel.id}.webp`;
    const filePath = path.join(dir, filename);

    await sharp(file.buffer)
      .resize(LOGO_MAX_SIZE, LOGO_MAX_SIZE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: LOGO_QUALITY })
      .toFile(filePath);

    const logoUrl = `/uploads/logos/${filename}`;
    const oldLogoUrl = channel.logoUrl;

    await this.prisma.channel.update({
      where: { id: channel.id },
      data: { logoUrl },
    });

    await this.auditService.log({
      coopId,
      entity: 'Coop',
      entityId: coopId,
      action: 'UPDATE',
      changes: [{ field: 'logoUrl', oldValue: oldLogoUrl, newValue: logoUrl }],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return { logoUrl };
  }

  async removeLogo(
    coopId: string,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ): Promise<void> {
    const channel = await this.prisma.channel.findFirst({
      where: { coopId, isDefault: true },
    });
    if (!channel) throw new NotFoundException('Default channel not found');

    const oldLogoUrl = channel.logoUrl;

    // Delete the file if it exists
    const filePath = path.join(UPLOAD_DIR, 'logos', `${channel.id}.webp`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    await this.prisma.channel.update({
      where: { id: channel.id },
      data: { logoUrl: null },
    });

    if (oldLogoUrl) {
      await this.auditService.log({
        coopId,
        entity: 'Coop',
        entityId: coopId,
        action: 'UPDATE',
        changes: [{ field: 'logoUrl', oldValue: oldLogoUrl, newValue: null }],
        actorId,
        ipAddress: ip,
        userAgent,
      });
    }
  }

  async uploadSignature(
    coopId: string,
    file: Express.Multer.File,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ certificateSignatureUrl: string }> {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file provided');
    }

    const allowedMimeTypes = ['image/jpeg', 'image/png'];
    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file type. Allowed: JPEG, PNG');
    }

    const dir = path.join(UPLOAD_DIR, 'signatures');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const filename = `${coopId}.png`;
    const filePath = path.join(dir, filename);

    // Normalise to PNG, cap at 800px wide
    await sharp(file.buffer)
      .resize(800, null, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toFile(filePath);

    const certificateSignatureUrl = `/uploads/signatures/${filename}`;
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { certificateSignatureUrl: true },
    });
    const oldUrl = coop?.certificateSignatureUrl;

    await this.prisma.coop.update({
      where: { id: coopId },
      data: { certificateSignatureUrl },
    });

    await this.auditService.log({
      coopId,
      entity: 'Coop',
      entityId: coopId,
      action: 'UPDATE',
      changes: [
        { field: 'certificateSignatureUrl', oldValue: oldUrl, newValue: certificateSignatureUrl },
      ],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return { certificateSignatureUrl };
  }

  async removeSignature(
    coopId: string,
    actorId?: string,
    ip?: string,
    userAgent?: string,
  ): Promise<void> {
    const filePath = path.join(UPLOAD_DIR, 'signatures', `${coopId}.png`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { certificateSignatureUrl: true },
    });
    const oldUrl = coop?.certificateSignatureUrl;

    await this.prisma.coop.update({
      where: { id: coopId },
      data: { certificateSignatureUrl: null },
    });

    if (oldUrl) {
      await this.auditService.log({
        coopId,
        entity: 'Coop',
        entityId: coopId,
        action: 'UPDATE',
        changes: [{ field: 'certificateSignatureUrl', oldValue: oldUrl, newValue: null }],
        actorId,
        ipAddress: ip,
        userAgent,
      });
    }
  }

  async getAdmins(coopId: string) {
    return this.prisma.coopAdmin.findMany({
      where: { coopId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
          },
        },
      },
    });
  }

  async addAdmin(coopId: string, userId: string) {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId } });
    if (!coop) {
      throw new NotFoundException('Cooperative not found');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Find the Admin default role for this coop
    const adminRole = await this.prisma.coopRole.findFirst({
      where: { coopId, name: 'Admin', isDefault: true },
    });
    if (!adminRole) {
      throw new NotFoundException('Admin role not found for this cooperative');
    }

    return this.prisma.coopAdmin.create({
      data: {
        coopId,
        userId,
        roles: {
          create: { roleId: adminRole.id },
        },
      },
    });
  }

  async removeAdmin(coopId: string, userId: string) {
    const admin = await this.prisma.coopAdmin.findUnique({
      where: {
        userId_coopId: { userId, coopId },
      },
    });

    if (!admin) {
      throw new NotFoundException('Admin not found');
    }

    return this.prisma.coopAdmin.delete({
      where: { id: admin.id },
    });
  }

  async lookupReferrer(slug: string, code: string) {
    const coop = await this.findBySlug(slug);
    const referrer = await this.prisma.shareholder.findFirst({
      where: {
        referralCode: { equals: code, mode: 'insensitive' },
        coopId: coop.id,
        status: 'ACTIVE',
      },
      select: { firstName: true, lastName: true, companyName: true },
    });
    if (!referrer) {
      throw new NotFoundException('Referral code not found');
    }
    const displayName =
      referrer.companyName ||
      [referrer.firstName, referrer.lastName ? `${referrer.lastName.charAt(0)}.` : '']
        .filter(Boolean)
        .join(' ');
    return { name: displayName };
  }

  async lookupReferralTarget(code: string) {
    const referrer = await this.prisma.shareholder.findFirst({
      where: { referralCode: { equals: code, mode: 'insensitive' }, status: 'ACTIVE' },
      select: {
        referralCode: true,
        coop: {
          select: {
            slug: true,
          },
        },
      },
    });

    if (!referrer?.coop?.slug) {
      throw new NotFoundException('Referral code not found');
    }

    return {
      coopSlug: referrer.coop.slug,
      referralCode: referrer.referralCode,
    };
  }

  async publicRegister(slug: string, dto: PublicRegisterDto, actorUserId?: string) {
    if (!dto.privacyAccepted) {
      throw new BadRequestException('You must accept the privacy policy');
    }

    const coop = await this.findBySlug(slug);
    await refusePublicSignupIfLapsed(this.prisma, coop);

    // Resolve referral code to referring shareholder
    let referralShareholderId: string | null = null;
    let referrer: { id: string; email: string | null; firstName: string | null } | null = null;
    if (dto.referralCode) {
      referrer = await this.prisma.shareholder.findFirst({
        where: {
          referralCode: { equals: dto.referralCode, mode: 'insensitive' },
          coopId: coop.id,
          status: 'ACTIVE',
        },
        select: { id: true, email: true, firstName: true },
      });
      if (referrer) {
        referralShareholderId = referrer.id;
      }
      // Invalid code: silently ignored, registration proceeds without attribution
    }

    let shareholderId: string;

    if (dto.shareholderId) {
      // An anonymous caller must not attach a purchase to a guessed shareholder id.
      const shareholder = await this.prisma.shareholder.findFirst({
        where: { id: dto.shareholderId, coopId: coop.id },
        select: { id: true, userId: true, type: true, registeredByUserId: true },
      });
      if (!shareholder) {
        throw new NotFoundException('Shareholder not found in this cooperative');
      }
      assertCanBuyForShareholder(shareholder, actorUserId);
      shareholderId = shareholder.id;
    } else {
      // Create new shareholder
      if (!dto.type) {
        throw new BadRequestException('Shareholder type is required for new registrations');
      }
      if (!dto.email) {
        throw new BadRequestException('Email is required for new registrations');
      }

      // Pre-flight: if a shareholder already exists with this email (e.g. migrated
      // from a historical register), don't 409. Return a soft signal so the client
      // can steer the user to the login / magic-link flow instead.
      // Skip for gift purchases — the email belongs to the recipient, not the
      // buyer, so "already a shareholder" is not a blocker and surfacing it
      // would leak the recipient's membership to an anonymous buyer.
      if (!dto.isGift) {
        const existing = await this.prisma.shareholder.findFirst({
          where: { coopId: coop.id, email: dto.email.toLowerCase() },
          select: { userId: true },
        });
        if (existing) {
          return {
            status: 'existing_shareholder' as const,
            email: dto.email.toLowerCase(),
            hasUserAccount: existing.userId !== null,
          };
        }
      }

      const newShareholder = await this.shareholdersService.create(coop.id, {
        type: dto.type,
        firstName: dto.firstName,
        lastName: dto.lastName,
        birthDate: dto.birthDate,
        companyName: dto.companyName,
        companyId: dto.companyId,
        vatNumber: dto.vatNumber,
        email: dto.email,
        phone: dto.phone,
        address: dto.address,
      });
      shareholderId = newShareholder.id;
    }

    // Block self-referral
    if (referralShareholderId === shareholderId) {
      referralShareholderId = null;
    }

    // Set referredByShareholderId on new shareholder (only if not already set - first referrer wins)
    if (referralShareholderId && !dto.shareholderId) {
      await this.prisma.shareholder.update({
        where: { id: shareholderId },
        data: { referredByShareholderId: referralShareholderId },
      });

      // Notify referrer via email
      if (referrer?.email) {
        const lastInitial = dto.lastName?.charAt(0);
        const referredName = lastInitial
          ? `${dto.firstName} ${lastInitial}.`
          : dto.firstName || 'coöperant';
        this.emailService
          .sendReferralSuccessNotification(coop.id, referrer.email, {
            referrerName: referrer.firstName || 'coöperant',
            referredName,
          })
          .catch((err) =>
            this.logger.error(`Failed to send referral notification: ${err.message}`),
          );
      }
    }

    const registration = await this.registrationsService.createBuy({
      coopId: coop.id,
      shareholderId,
      shareClassId: dto.shareClassId,
      quantity: dto.quantity,
      projectId: dto.projectId,
      referralShareholderId,
      privacyAcceptedAt: new Date(),
      privacyVersion: PRIVACY_VERSION,
    });

    return {
      status: 'registered' as const,
      registrationId: registration.id,
      ogmCode: registration.ogmCode ?? null,
      shareholderId,
    };
  }

  async regenerateApiKey(coopId: string, actorId?: string, ip?: string, userAgent?: string) {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId } });
    if (!coop) throw new NotFoundException('Cooperative not found');

    const rawKey = randomBytes(32).toString('hex');
    const prefix = rawKey.substring(0, 8);
    const hash = await bcrypt.hash(rawKey, 10);

    await this.prisma.coop.update({
      where: { id: coopId },
      data: { apiKeyHash: hash, apiKeyPrefix: prefix },
    });

    await this.auditService.log({
      coopId,
      entity: 'Coop',
      entityId: coopId,
      action: 'UPDATE',
      changes: [
        {
          field: 'apiKey',
          oldValue: coop.apiKeyHash ? '(regenerated)' : '(none)',
          newValue: '(new key)',
        },
      ],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return { apiKey: rawKey, prefix };
  }

  async findByApiKey(rawKey: string) {
    // Use the key prefix (first 8 chars) to narrow down candidates before bcrypt compare
    const prefix = rawKey.substring(0, 8);
    const candidates = await this.prisma.coop.findMany({
      where: { apiKeyPrefix: prefix },
      select: {
        id: true,
        apiKeyHash: true,
        ecoPowerEnabled: true,
        ecoPowerMinThresholdType: true,
        ecoPowerMinThreshold: true,
      },
    });

    for (const coop of candidates) {
      if (coop.apiKeyHash && (await bcrypt.compare(rawKey, coop.apiKeyHash))) {
        return coop;
      }
    }
    return null;
  }
}
