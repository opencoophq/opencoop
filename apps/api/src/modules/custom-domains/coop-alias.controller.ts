import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { SkipSubscriptionCheck } from '../../common/decorators/skip-subscription-check.decorator';
import { BillingService } from '../billing/billing.service';
import { CoopAliasService } from './coop-alias.service';
import { SetCoopAliasDto } from './dto/set-coop-alias.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/alias')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, SubscriptionGuard, PermissionGuard)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@RequirePermission('canManageSettings')
export class CoopAliasController {
  constructor(
    private readonly alias: CoopAliasService,
    private readonly billing: BillingService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Alias host, CNAME target and whether the alias is on (Pro only)' })
  get(@Param('coopId') coopId: string) {
    return this.alias.get(coopId);
  }

  // Switching off is always allowed, also for a read-only (expired) coop, so
  // the class-level SubscriptionGuard is skipped here and the same check runs
  // below for switching on only.
  @Put()
  @SkipSubscriptionCheck()
  @ApiOperation({ summary: 'Switch the <slug>.opencoop.be alias on (Pro only) or off' })
  async set(
    @Param('coopId') coopId: string,
    @Body() dto: SetCoopAliasDto,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    if (dto.enabled && user.role !== 'SYSTEM_ADMIN' && (await this.billing.isReadOnly(coopId))) {
      throw new ForbiddenException({
        statusCode: 403,
        message: 'Your subscription has expired. Please subscribe to continue.',
        error: 'Forbidden',
        code: 'SUBSCRIPTION_REQUIRED',
      });
    }
    return this.alias.set(coopId, dto.enabled, {
      actorId: user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
