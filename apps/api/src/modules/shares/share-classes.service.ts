import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { CreateShareClassDto } from './dto/create-share-class.dto';
import { UpdateShareClassDto } from './dto/update-share-class.dto';

@Injectable()
export class ShareClassesService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private planLimits: PlanLimitsService,
  ) {}

  async findAll(coopId: string) {
    return this.prisma.shareClass.findMany({
      where: { coopId },
      orderBy: { code: 'asc' },
    });
  }

  async findById(id: string, coopId: string) {
    const shareClass = await this.prisma.shareClass.findFirst({
      where: { id, coopId },
    });

    if (!shareClass) {
      throw new NotFoundException('Share class not found');
    }

    return shareClass;
  }

  async create(coopId: string, dto: CreateShareClassDto, actorId?: string, ip?: string, userAgent?: string) {
    const existing = await this.prisma.shareClass.findFirst({
      where: { coopId, code: dto.code },
    });

    if (existing) {
      throw new ConflictException('Share class code already exists');
    }

    await this.planLimits.assertCanAddShareClasses(coopId, 1);

    const shareClass = await this.prisma.shareClass.create({
      data: {
        ...dto,
        coopId,
      },
    });

    // Auto-link to default channel
    const defaultChannel = await this.prisma.channel.findFirst({
      where: { coopId, isDefault: true },
    });
    if (defaultChannel) {
      await this.prisma.channelShareClass.create({
        data: { channelId: defaultChannel.id, shareClassId: shareClass.id },
      });
    }

    await this.auditService.log({
      coopId,
      entity: 'ShareClass',
      entityId: shareClass.id,
      action: 'CREATE',
      changes: [{ field: 'name', oldValue: null, newValue: dto.name }],
      actorId,
      ipAddress: ip,
      userAgent,
    });

    return shareClass;
  }

  async importCsv(
    coopId: string,
    csvContent: string,
  ): Promise<{ imported: number; skipped: number }> {
    const lines = csvContent.split('\n').filter((l) => l.trim());
    if (lines.length < 2) {
      throw new BadRequestException('CSV file is empty or has no data rows');
    }

    // Parse every row first: the plan limit is checked once, before any write.
    type ParsedRow = {
      name: string;
      code: string;
      pricePerShare: number;
      minShares: number;
      maxShares: number | null;
      hasVotingRights: boolean;
      dividendRateOverride: number | null;
    };
    const rows: ParsedRow[] = [];
    let skipped = 0;

    for (const line of lines.slice(1)) {
      const fields = line.split(';').map((f) => f.trim().replace(/^"|"$/g, ''));
      const [name, code, pricePerShareStr, minSharesStr, maxSharesStr, hasVotingRightsStr, dividendRateStr] = fields;

      if (!name || !code || !pricePerShareStr) {
        skipped++;
        continue;
      }

      const pricePerShare = parseFloat(pricePerShareStr.replace(',', '.'));
      if (isNaN(pricePerShare)) {
        skipped++;
        continue;
      }

      const dividendRateOverride = dividendRateStr
        ? parseFloat(dividendRateStr.replace(',', '.')) / 100
        : null;

      rows.push({
        name,
        code,
        pricePerShare,
        minShares: parseInt(minSharesStr) || 1,
        maxShares: maxSharesStr ? parseInt(maxSharesStr) || null : null,
        hasVotingRights: hasVotingRightsStr
          ? !['false', '0', 'no', 'nee'].includes(hasVotingRightsStr.toLowerCase())
          : true,
        dividendRateOverride:
          dividendRateOverride !== null && !isNaN(dividendRateOverride)
            ? dividendRateOverride
            : null,
      });
    }

    // Rows whose code already exists are skipped, and a repeated code creates one class.
    // Only codes that would create a new class count against the plan limit.
    const existingCodes = new Set(
      (
        await this.prisma.shareClass.findMany({
          where: { coopId, code: { in: rows.map((row) => row.code) } },
          select: { code: true },
        })
      ).map((shareClass) => shareClass.code),
    );
    const newCodes = new Set(
      rows.map((row) => row.code).filter((code) => !existingCodes.has(code)),
    );
    if (newCodes.size > 0) {
      await this.planLimits.assertCanAddShareClasses(coopId, newCodes.size);
    }

    let imported = 0;
    const defaultChannel = await this.prisma.channel.findFirst({
      where: { coopId, isDefault: true },
    });

    for (const row of rows) {
      if (!newCodes.has(row.code)) {
        skipped++;
        continue;
      }
      newCodes.delete(row.code);

      const shareClass = await this.prisma.shareClass.create({
        data: { coopId, ...row },
      });

      // Auto-link to default channel
      if (defaultChannel) {
        await this.prisma.channelShareClass.create({
          data: { channelId: defaultChannel.id, shareClassId: shareClass.id },
        });
      }

      imported++;
    }

    return { imported, skipped };
  }

  async update(id: string, coopId: string, dto: UpdateShareClassDto, actorId?: string, ip?: string, userAgent?: string) {
    const old = await this.findById(id, coopId);

    if (dto.code) {
      const existing = await this.prisma.shareClass.findFirst({
        where: { coopId, code: dto.code, NOT: { id } },
      });
      if (existing) {
        throw new ConflictException('Share class code already exists');
      }
    }

    const updated = await this.prisma.shareClass.update({
      where: { id },
      data: dto,
    });

    const changes = this.auditService.diff(
      old as unknown as Record<string, unknown>,
      dto as Record<string, unknown>,
    );
    if (changes.length > 0) {
      await this.auditService.log({
        coopId,
        entity: 'ShareClass',
        entityId: id,
        action: 'UPDATE',
        changes,
        actorId,
        ipAddress: ip,
        userAgent,
      });
    }

    return updated;
  }
}
