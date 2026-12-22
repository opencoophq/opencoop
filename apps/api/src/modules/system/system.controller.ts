import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  Logger,
} from '@nestjs/common';
import { Request } from 'express';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { CoopsService } from '../coops/coops.service';
import { BillingService } from '../billing/billing.service';
import { CreateCoopDto } from '../coops/dto/create-coop.dto';
import { SystemUpdateCoopDto } from './dto/system-update-coop.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UpdateCoopBillingDto } from './dto/update-coop-billing.dto';
import { ReverseChargeApprovalDto } from './dto/reverse-charge-approval.dto';
import { AuditService } from '../audit/audit.service';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePlatformApiKeyDto } from './dto/create-platform-api-key.dto';
import { PlatformStatsService } from './platform-stats.service';
import { HostResolverService } from '../hosts/host-resolver.service';

@ApiTags('system')
@Controller('system')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SYSTEM_ADMIN')
@ApiBearerAuth()
export class SystemController {
  private readonly logger = new Logger(SystemController.name);

  constructor(
    private coopsService: CoopsService,
    private billingService: BillingService,
    private auditService: AuditService,
    private apiKeysService: ApiKeysService,
    private platformStats: PlatformStatsService,
    private prisma: PrismaService,
    private hostResolver: HostResolverService,
  ) {}

  // ==================== COOPS ====================

  @Get('coops')
  @ApiOperation({ summary: 'Get all coops' })
  async getCoops() {
    return this.coopsService.findAll();
  }

  @Post('coops')
  @ApiOperation({ summary: 'Create a new coop' })
  async createCoop(
    @Body() createCoopDto: CreateCoopDto,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    return this.coopsService.create(createCoopDto, {
      id: user.id,
      email: user.email,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Put('coops/:id')
  @ApiOperation({ summary: 'Update a coop' })
  async updateCoop(
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
    @Body() updateCoopDto: SystemUpdateCoopDto,
  ) {
    return this.coopsService.update(id, updateCoopDto, user.id);
  }

  @Get('coops/:id/admins')
  @ApiOperation({ summary: 'Get coop admins' })
  async getCoopAdmins(@Param('id') id: string) {
    return this.coopsService.getAdmins(id);
  }

  @Post('coops/:id/admins')
  @ApiOperation({ summary: 'Add a coop admin' })
  async addCoopAdmin(@Param('id') id: string, @Body('userId') userId: string) {
    // Only upgrade role if user is a regular shareholder (don't downgrade system admins)
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user && user.role === 'SHAREHOLDER') {
      await this.prisma.user.update({
        where: { id: userId },
        data: { role: 'COOP_ADMIN' },
      });
    }

    return this.coopsService.addAdmin(id, userId);
  }

  @Delete('coops/:id/admins/:userId')
  @ApiOperation({ summary: 'Remove a coop admin' })
  async removeCoopAdmin(@Param('id') id: string, @Param('userId') userId: string) {
    return this.coopsService.removeAdmin(id, userId);
  }

  // ==================== STATS ====================

  @Get('stats')
  @ApiOperation({ summary: 'Get system statistics' })
  async getStats() {
    return this.platformStats.getSystemStats();
  }

  // ==================== PLATFORM API KEYS ====================

  @Get('api-keys')
  @ApiOperation({ summary: 'List live platform API keys (read-only, all coops)' })
  async listPlatformApiKeys() {
    return this.apiKeysService.findPlatformKeys();
  }

  @Post('api-keys')
  @ApiOperation({
    summary: 'Create a read-only platform API key for yourself. The raw key is returned once.',
  })
  async createPlatformApiKey(
    @CurrentUser() user: CurrentUserData,
    @Body() dto: CreatePlatformApiKeyDto,
  ) {
    return this.apiKeysService.createPlatformKey(user.id, dto.name);
  }

  @Delete('api-keys/:id')
  @ApiOperation({ summary: 'Revoke a platform API key' })
  async revokePlatformApiKey(@Param('id') id: string) {
    await this.apiKeysService.revokePlatformKey(id);
    return { success: true };
  }

  // ==================== USERS ====================

  @Get('users')
  @ApiOperation({ summary: 'Get all users' })
  async getUsers() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        preferredLanguage: true,
        emailVerified: true,
        createdAt: true,
        coopAdminOf: {
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Put('users/:id/role')
  @ApiOperation({ summary: 'Update user role' })
  async updateUserRole(@Param('id') id: string, @Body() updateUserRoleDto: UpdateUserRoleDto) {
    return this.prisma.user.update({
      where: { id },
      data: { role: updateUserRoleDto.role as any },
      select: {
        id: true,
        email: true,
        role: true,
      },
    });
  }

  // ==================== BILLING ====================

  @Put('coops/:id/billing')
  @ApiOperation({ summary: 'Update coop billing (extend trial, change plan)' })
  async updateCoopBilling(@Param('id') id: string, @Body() data: UpdateCoopBillingDto) {
    const result = await this.billingService.adminUpdateBilling(id, data);
    // The host resolver serves custom domains and aliases only for Pro coops. Drop the
    // cached hosts so a plan change applies now, not after the cache TTL. The billing
    // change is committed; a cache failure only delays it by the TTL.
    await this.hostResolver.invalidateCoop(id).catch((error: unknown) => {
      this.logger.warn(
        `Host cache invalidation failed after billing change for coop ${id}: ${
          error instanceof Error ? error.name : typeof error
        }`,
      );
    });
    return result;
  }

  @Put('coops/:id/reverse-charge-approval')
  @ApiOperation({ summary: 'Approve reverse charge for one exact EU VAT number of a coop' })
  async approveReverseCharge(
    @Param('id') id: string,
    @Body() data: ReverseChargeApprovalDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.billingService.approveReverseCharge(id, data.vatNumber, user.id);
  }

  @Delete('coops/:id/reverse-charge-approval')
  @ApiOperation({ summary: 'Revoke the reverse-charge approval of a coop' })
  async revokeReverseCharge(@Param('id') id: string, @CurrentUser() user: CurrentUserData) {
    return this.billingService.revokeReverseCharge(id, user.id);
  }

  // ==================== AUDIT LOGS ====================

  @Get('audit-logs')
  @ApiOperation({ summary: 'Get global audit logs' })
  async getAuditLogs(
    @Query('coopId') coopId?: string,
    @Query('entity') entity?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('action') action?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.auditService.findAll({
      coopId,
      entity,
      entityId,
      actorId,
      action,
      page: Number(page) || 1,
      limit: Number(limit) || 50,
    });
  }
}
