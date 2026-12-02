import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { SkipSubscriptionCheck } from '../../common/decorators/skip-subscription-check.decorator';
import { BillingService } from './billing.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';

@ApiTags('billing')
@Controller('admin/coops/:coopId/billing')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, PermissionGuard)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@SkipSubscriptionCheck()
@ApiBearerAuth()
export class BillingController {
  constructor(private billingService: BillingService) {}

  @Get()
  @ApiOperation({ summary: 'Get billing info for a coop' })
  async getBillingInfo(@Param('coopId') coopId: string) {
    return this.billingService.getBillingInfo(coopId);
  }

  @Post('checkout')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Create a Stripe checkout session' })
  async createCheckoutSession(@Param('coopId') coopId: string, @Body() dto: CreateCheckoutDto) {
    return this.billingService.createCheckoutSession(coopId, dto.plan, dto.billingPeriod, {
      country: dto.country,
      vatNumber: dto.vatNumber,
    });
  }

  @Post('upgrade')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Upgrade an Essentials subscription to Professional' })
  async upgradeToProfessional(@Param('coopId') coopId: string) {
    return this.billingService.upgradeToProfessional(coopId);
  }

  @Post('confirm-payment')
  @RequirePermission('canManageSettings')
  @ApiOperation({
    summary: 'Link to confirm a payment that needs 3-D Secure (hosted invoice, else portal)',
  })
  async createPaymentConfirmationLink(@Param('coopId') coopId: string) {
    return this.billingService.createPaymentConfirmationLink(coopId);
  }

  @Post('portal')
  @RequirePermission('canManageSettings')
  @ApiOperation({ summary: 'Create a Stripe customer portal session' })
  async createPortalSession(@Param('coopId') coopId: string) {
    return this.billingService.createPortalSession(coopId);
  }
}
