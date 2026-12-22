import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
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
import { isPermitted } from '../../common/utils/coop-permissions';
import { ShareholderNoteBodyDto } from './dto/shareholder-note-body.dto';
import { ListShareholderNotesDto } from './dto/list-shareholder-notes.dto';
import { NoteActor, ShareholderNotesService } from './shareholder-notes.service';

/**
 * Internal notes about a shareholder. Admin only: the same people who can open the
 * unmasked shareholder page (canManageShareholders + canViewPII). Edit and delete are
 * further limited to the author or an admin with canManageAdmins, in the service.
 * Contract: docs/api/shareholder-notes.md.
 */
@ApiTags('Shareholder notes')
@Controller('admin/coops/:coopId/shareholders/:shareholderId/notes')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, SubscriptionGuard, PermissionGuard)
@Roles('SYSTEM_ADMIN', 'COOP_ADMIN')
@RequirePermission('canManageShareholders', 'canViewPII')
@ApiBearerAuth()
export class ShareholderNotesController {
  constructor(private readonly notes: ShareholderNotesService) {}

  @Get()
  @ApiOperation({ summary: 'List internal notes of a shareholder, newest first' })
  list(
    @Param('coopId') coopId: string,
    @Param('shareholderId') shareholderId: string,
    @CurrentUser() user: CurrentUserData,
    @Query() query: ListShareholderNotesDto,
  ) {
    return this.notes.list(coopId, shareholderId, actorFrom(user, coopId), query);
  }

  @Post()
  @ApiOperation({ summary: 'Add an internal note' })
  async create(
    @Param('coopId') coopId: string,
    @Param('shareholderId') shareholderId: string,
    @CurrentUser() user: CurrentUserData,
    @Body() dto: ShareholderNoteBodyDto,
    @Req() req: Request,
  ) {
    const authorLabel = await this.notes.labelForUser(user.id);
    return this.notes.create(
      coopId,
      shareholderId,
      actorFrom(user, coopId),
      dto.body,
      { source: 'dashboard', authorLabel },
      auditFrom(req),
    );
  }

  @Patch(':noteId')
  @ApiOperation({ summary: 'Edit an internal note (author or canManageAdmins)' })
  update(
    @Param('coopId') coopId: string,
    @Param('shareholderId') shareholderId: string,
    @Param('noteId') noteId: string,
    @CurrentUser() user: CurrentUserData,
    @Body() dto: ShareholderNoteBodyDto,
    @Req() req: Request,
  ) {
    return this.notes.update(
      coopId,
      shareholderId,
      noteId,
      actorFrom(user, coopId),
      dto.body,
      auditFrom(req),
    );
  }

  @Delete(':noteId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete an internal note (soft; author or canManageAdmins)' })
  async remove(
    @Param('coopId') coopId: string,
    @Param('shareholderId') shareholderId: string,
    @Param('noteId') noteId: string,
    @CurrentUser() user: CurrentUserData,
    @Req() req: Request,
  ): Promise<void> {
    await this.notes.remove(coopId, shareholderId, noteId, actorFrom(user, coopId), auditFrom(req));
  }
}

export function actorFrom(user: CurrentUserData, coopId: string): NoteActor {
  const permissions = user.coopPermissions?.[coopId] ?? {};
  return {
    userId: user.id,
    isSystemAdmin: user.role === 'SYSTEM_ADMIN',
    canManageAdmins: isPermitted(permissions, 'canManageAdmins'),
  };
}

function auditFrom(req: Request) {
  return { ipAddress: req.ip, userAgent: req.headers['user-agent'] };
}
