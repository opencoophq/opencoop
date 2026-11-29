import { Controller, Get, Post, Put, Patch, Param, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { PontoService } from './ponto.service';
import { UpdatePontoAccountDto, UpdatePontoSettingsDto } from './dto/ponto-connect.dto';

@ApiTags('ponto-admin')
@Controller('admin/coops/:coopId/ponto')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, SubscriptionGuard, PermissionGuard)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@ApiBearerAuth()
export class PontoAdminController {
  constructor(
    private readonly pontoService: PontoService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('status')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Get Ponto connection status' })
  async getStatus(@Param('coopId') coopId: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { pontoEnabled: true, autoMatchPayments: true, pontoAutoMatchRule: true },
    });

    const connection = await this.pontoService.getConnectionStatus(coopId);

    return {
      pontoEnabled: coop?.pontoEnabled ?? false,
      autoMatchPayments: coop?.autoMatchPayments ?? true,
      autoMatchRule: coop?.pontoAutoMatchRule ?? 'EXACT_REMAINING',
      connection,
    };
  }

  @Get('connect')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Get OAuth redirect URL to connect Ponto' })
  async connect(@Param('coopId') coopId: string) {
    return this.pontoService.initiateConnection(coopId);
  }

  @Post('disconnect')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Disconnect Ponto bank connection' })
  async disconnect(@Param('coopId') coopId: string, @CurrentUser() user: CurrentUserData) {
    const { pendingRevoke } = await this.pontoService.disconnect(coopId, user?.id);
    return { success: true, pendingRevoke };
  }

  @Post('reauthorize')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Re-authorize the Ponto connection' })
  async reauthorize(@Param('coopId') coopId: string) {
    return this.pontoService.reauthorize(coopId);
  }

  @Put('settings')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Update Ponto auto-match settings' })
  async updateSettings(
    @Param('coopId') coopId: string,
    @Body() dto: UpdatePontoSettingsDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.pontoService.updateSettings(
      coopId,
      { autoMatchPayments: dto.autoMatchPayments, autoMatchRule: dto.autoMatchRule },
      user?.id,
    );
  }

  @Patch('accounts/:accountId')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Turn syncing on or off for one Ponto account' })
  async updateAccount(
    @Param('coopId') coopId: string,
    @Param('accountId') accountId: string,
    @Body() dto: UpdatePontoAccountDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.pontoService.setAccountSyncEnabled(coopId, accountId, dto.syncEnabled, user?.id);
  }
}
