import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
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
import { CustomDomainService, type CustomDomainActor } from './custom-domain.service';
import { CustomDomainsEnabledGuard } from './custom-domains-enabled.guard';
import { RegisterCustomDomainDto } from './dto/register-custom-domain.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/custom-domain')
// The flag guard runs first: flags off means 404 before any other guard reads the DB.
@UseGuards(
  CustomDomainsEnabledGuard,
  JwtAuthGuard,
  RolesGuard,
  CoopGuard,
  SubscriptionGuard,
  PermissionGuard,
)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@RequirePermission('canManageSettings')
export class CustomDomainController {
  constructor(private readonly customDomains: CustomDomainService) {}

  @Get()
  @ApiOperation({ summary: 'Custom domain, status and the DNS records to add (Pro only)' })
  get(@Param('coopId') coopId: string) {
    return this.customDomains.get(coopId);
  }

  @Put()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Claim a custom domain for this coop (Pro only)' })
  register(
    @Param('coopId') coopId: string,
    @Body() dto: RegisterCustomDomainDto,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    return this.customDomains.register(coopId, dto.host, actorOf(user, req));
  }

  @Post('check')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Check DNS, proof and certificate for the custom domain now' })
  check(
    @Param('coopId') coopId: string,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    return this.customDomains.check(coopId, actorOf(user, req));
  }

  // Removing is always allowed, also for a read-only (expired) coop.
  @Delete()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @SkipSubscriptionCheck()
  @ApiOperation({ summary: 'Remove the custom domain' })
  remove(
    @Param('coopId') coopId: string,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ) {
    return this.customDomains.remove(coopId, actorOf(user, req));
  }
}

function actorOf(user: CurrentUserData, req: Request): CustomDomainActor {
  return { actorId: user.id, ipAddress: req.ip, userAgent: req.headers['user-agent'] };
}
