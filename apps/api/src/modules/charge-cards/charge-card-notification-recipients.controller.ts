import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { ChargeCardNotificationRecipientsService } from './charge-card-notification-recipients.service';
import {
  AddChargeCardNotificationRecipientDto,
  SetEnabledDto,
} from './dto/charge-card-notification-recipients.dto';

/**
 * Settings screen "Meldingen laadpasaanvragen". Coop admins with
 * canManageSettings only, the same permission as the other coop settings.
 */
@ApiTags('charge-cards-admin')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/charge-card-notifications')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, SubscriptionGuard, PermissionGuard)
@Roles('COOP_ADMIN', 'SYSTEM_ADMIN')
@RequirePermission('canManageSettings')
export class ChargeCardNotificationRecipientsController {
  constructor(private readonly recipients: ChargeCardNotificationRecipientsService) {}

  @Get()
  @ApiOperation({ summary: 'Master switch and recipients of the charge card request notice' })
  get(@Param('coopId') coopId: string) {
    return this.recipients.get(coopId);
  }

  @Patch()
  @ApiOperation({ summary: 'Turn the charge card request notice on or off for this coop' })
  setEnabled(
    @Param('coopId') coopId: string,
    @Body() dto: SetEnabledDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.recipients.setEnabled(coopId, dto.enabled, user.id);
  }

  @Post('recipients')
  @ApiOperation({ summary: 'Add a recipient (max 10 per coop)' })
  add(
    @Param('coopId') coopId: string,
    @Body() dto: AddChargeCardNotificationRecipientDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.recipients.add(coopId, dto.email, user.id);
  }

  @Patch('recipients/:id')
  @ApiOperation({ summary: 'Turn one recipient on or off' })
  setRecipientEnabled(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() dto: SetEnabledDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.recipients.setRecipientEnabled(coopId, id, dto.enabled, user.id);
  }

  @Delete('recipients/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a recipient' })
  async remove(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    await this.recipients.remove(coopId, id, user.id);
  }
}
