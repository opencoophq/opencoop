import { Controller, Get, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { DividendSepaService } from './dividend-sepa.service';
import { SepaExportQueryDto } from './sepa/sepa-export-query.dto';

// Same guard stack and permission as the dividend routes in AdminController.
// Every route answers 404 while the coop's dividendSepaExportEnabled flag is off.
@ApiTags('dividends')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/dividends/:id/sepa')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, SubscriptionGuard, PermissionGuard)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@RequirePermission('canManageDividends')
export class DividendSepaController {
  constructor(private readonly sepa: DividendSepaService) {}

  @Get()
  @ApiOperation({ summary: 'SEPA payout preview: included total and excluded payouts' })
  summary(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    // Same rule as AdminController.canViewPII: names of excluded members are masked without it.
    const canViewPII =
      user.role === 'SYSTEM_ADMIN' || user.coopPermissions?.[coopId]?.canViewPII !== false;
    return this.sepa.getSummary(coopId, id, canViewPII);
  }

  // Lists every member's IBAN and name, so PII access is required on top.
  @Get('pain001')
  @RequirePermission('canManageDividends', 'canViewPII')
  @ApiProduces('application/xml')
  @ApiOperation({ summary: 'SEPA credit transfer file (pain.001.001.09) for the payouts' })
  async pain001(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Query() query: SepaExportQueryDto,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { filename, xml } = await this.sepa.buildFile(coopId, id, {
      executionDate: query.executionDate,
      actorId: user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(xml);
  }

  // Lists member names.
  @Get('excluded.csv')
  @RequirePermission('canManageDividends', 'canViewPII')
  @ApiProduces('text/csv')
  @ApiOperation({ summary: 'Payouts left out of the SEPA file, with the reason' })
  async excludedCsv(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.sepa.buildExcludedCsv(coopId, id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  }
}
