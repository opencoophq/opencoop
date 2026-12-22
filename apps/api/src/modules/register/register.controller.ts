import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { FormalRegisterEnabledGuard } from './formal-register-enabled.guard';
import { RegisterService } from './register.service';
import {
  RegisterEntriesQueryDto,
  RegisterExtractQueryDto,
  RegisterHoldingsQueryDto,
  VerifyExtractQueryDto,
} from './dto/register-query.dto';

/** Same rule as the admin shareholder endpoints: masked only on an explicit false. */
export function canViewPII(user: CurrentUserData, coopId: string): boolean {
  return user.role === 'SYSTEM_ADMIN' || user.coopPermissions?.[coopId]?.canViewPII !== false;
}

@ApiTags('register')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/register')
// FormalRegisterEnabledGuard runs last, so a caller without access gets 403, not
// a hint whether the feature is on. Every route answers 404 while the flag is off.
@UseGuards(
  JwtAuthGuard,
  RolesGuard,
  CoopGuard,
  SubscriptionGuard,
  PermissionGuard,
  FormalRegisterEnabledGuard,
)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@RequirePermission('canViewShareholderRegister')
export class RegisterController {
  constructor(private readonly register: RegisterService) {}

  @Get()
  @ApiOperation({ summary: 'Holdings per member on a register day, from the formal register' })
  holdings(
    @Param('coopId') coopId: string,
    @Query() query: RegisterHoldingsQueryDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.register.getHoldings(coopId, query, canViewPII(user, coopId));
  }

  @Get('entries')
  @ApiOperation({ summary: 'Register entries up to a register day, by sequence number' })
  entries(
    @Param('coopId') coopId: string,
    @Query() query: RegisterEntriesQueryDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.register.getEntries(coopId, query, canViewPII(user, coopId));
  }

  // Prints identity and residence, so PII access is required on top of the register.
  @Get('extract')
  @RequirePermission('canViewShareholderRegister', 'canViewPII')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'PDF extract (member or full register); logged with its fingerprint' })
  async extract(
    @Param('coopId') coopId: string,
    @Query() query: RegisterExtractQueryDto,
    @CurrentUser() user: CurrentUserData,
    @Res() res: Response,
  ) {
    const result = await this.register.generateExtract(coopId, query, user.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Register-Extract-Id', result.extractId);
    res.setHeader('X-Register-Extract-Hash', result.contentHash);
    res.send(result.pdf);
  }

  @Get('extracts/verify')
  @ApiOperation({ summary: 'Check a printed fingerprint against the extracts of this coop' })
  verify(@Param('coopId') coopId: string, @Query() query: VerifyExtractQueryDto) {
    return this.register.verifyExtract(coopId, query.hash);
  }

  @Get('reconciliation')
  @ApiOperation({ summary: 'Compare register holdings with the operational tables' })
  reconciliation(@Param('coopId') coopId: string) {
    return this.register.reconcile(coopId);
  }
}
