import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Response } from 'express';
import type {
  ResolutionBallotStateDto,
  ResolutionVotesDto,
  VotingWeightsPreviewDto,
} from '@opencoop/shared';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiBearerAuth, ApiConsumes, ApiBody, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { MeetingsService } from './meetings.service';
import { AgendaService } from './agenda.service';
import { ProxiesService } from './proxies.service';
import { VotesService } from './votes.service';
import { VotingRulesService } from './voting-rules.service';
import { ConvocationService } from './convocation.service';
import { KioskService } from './kiosk.service';
import { AttendanceService } from './attendance.service';
import { MinutesService } from './minutes.service';
import { MeetingPdfService } from './pdf.service';
import { MeetingDocumentsService } from './meeting-documents.service';
import { RsvpService } from './rsvp.service';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { UpdateMeetingDto } from './dto/update-meeting.dto';
import { CreateAgendaItemDto } from './dto/create-agenda-item.dto';
import { UpdateAgendaItemDto } from './dto/update-agenda-item.dto';
import { CreateProxyDto } from './dto/create-proxy.dto';
import { BulkRecordVotesDto } from './dto/record-vote.dto';
import { SendConvocationDto } from './dto/send-convocation.dto';
import { UploadMeetingDocumentDto } from './dto/upload-meeting-document.dto';
import { UpdateMeetingDocumentDto } from './dto/update-meeting-document.dto';
import { UpdateDocumentsEmailDraftDto } from './dto/update-documents-email-draft.dto';
import { RsvpUpdateDto } from './dto/rsvp-update.dto';
import { CancelMeetingDto } from './dto/cancel-meeting.dto';
import { UpdateMinutesDto } from './dto/update-minutes.dto';

/** Same rule as the admin shareholder endpoints: names hidden only on an explicit false. */
function canViewPII(user: CurrentUserData, coopId: string): boolean {
  return user.role === 'SYSTEM_ADMIN' || user.coopPermissions?.[coopId]?.canViewPII !== false;
}

@ApiTags('Meetings')
@ApiBearerAuth()
@Controller('admin/coops/:coopId/meetings')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard, PermissionGuard)
@Roles('COOP_ADMIN', 'SYSTEM_ADMIN')
@RequirePermission('canManageMeetings')
export class MeetingsController {
  constructor(
    private meetings: MeetingsService,
    private agenda: AgendaService,
    private proxies: ProxiesService,
    private votes: VotesService,
    private convocation: ConvocationService,
    private kiosk: KioskService,
    private attendance: AttendanceService,
    private minutes: MinutesService,
    private pdf: MeetingPdfService,
    private documents: MeetingDocumentsService,
    private rsvp: RsvpService,
    private votingRules: VotingRulesService,
  ) {}

  @Post()
  create(@Param('coopId') coopId: string, @Body() dto: CreateMeetingDto) {
    return this.meetings.create(coopId, dto);
  }

  @Get()
  list(@Param('coopId') coopId: string) {
    return this.meetings.list(coopId);
  }

  @Get(':id')
  get(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.meetings.get(coopId, id);
  }

  @Patch(':id')
  update(@Param('coopId') coopId: string, @Param('id') id: string, @Body() dto: UpdateMeetingDto) {
    return this.meetings.update(coopId, id, dto);
  }

  @Delete(':id')
  delete(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.meetings.delete(coopId, id);
  }

  @Post(':id/cancel')
  cancel(@Param('coopId') coopId: string, @Param('id') id: string, @Body() dto: CancelMeetingDto) {
    return this.meetings.cancel(coopId, id, dto.reason);
  }

  @Post(':id/agenda-items')
  addAgendaItem(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() dto: CreateAgendaItemDto,
  ) {
    return this.agenda.addItem(coopId, id, dto);
  }

  @Patch(':id/agenda-items/:itemId')
  updateAgendaItem(
    @Param('coopId') coopId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateAgendaItemDto,
  ) {
    return this.agenda.updateItem(coopId, itemId, dto);
  }

  @Delete(':id/agenda-items/:itemId')
  removeAgendaItem(@Param('coopId') coopId: string, @Param('itemId') itemId: string) {
    return this.agenda.removeItem(coopId, itemId);
  }

  @Post(':id/agenda-items/:itemId/attachments')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadAgendaAttachment(
    @Param('coopId') coopId: string,
    @Param('itemId') itemId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.agenda.addAttachment(coopId, itemId, file);
  }

  @Post(':id/proxies')
  createProxy(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() dto: CreateProxyDto,
  ) {
    return this.proxies.create(coopId, id, dto.grantorShareholderId, dto.delegateShareholderId);
  }

  @Get(':id/proxies')
  listProxies(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.proxies.list(coopId, id);
  }

  @Delete(':id/proxies/:proxyId')
  revokeProxy(@Param('coopId') coopId: string, @Param('proxyId') proxyId: string) {
    return this.proxies.revoke(coopId, proxyId);
  }

  @Post(':id/resolutions/:resId/votes')
  recordVotes(
    @Param('coopId') coopId: string,
    @Param('resId') resId: string,
    @Body() dto: BulkRecordVotesDto,
  ) {
    return this.votes.recordVotes(coopId, resId, dto.votes);
  }

  @Get(':id/resolutions/:resId/votes')
  @ApiOperation({ summary: 'Votes of one resolution with raw, counted and capped weight' })
  resolutionVotes(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('resId') resId: string,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ResolutionVotesDto> {
    return this.votingRules.resolutionVotes(coopId, id, resId, canViewPII(user, coopId));
  }

  @Get(':id/resolutions/:resId/ballot-state')
  @ApiOperation({
    summary: "Which members have a vote (no choices), plus the signed-in user's own choices",
  })
  ballotState(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('resId') resId: string,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ResolutionBallotStateDto> {
    return this.votes.ballotState(coopId, id, resId, user.id);
  }

  @Get(':id/voting-weights')
  @ApiOperation({ summary: 'Vote weights under the statutory voting rules (cap, art. 6:41)' })
  votingWeights(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
  ): Promise<VotingWeightsPreviewDto> {
    return this.votingRules.preview(coopId, id, canViewPII(user, coopId));
  }

  @Post(':id/resolutions/:resId/close')
  closeResolution(@Param('coopId') coopId: string, @Param('resId') resId: string) {
    return this.votes.closeResolution(coopId, resId);
  }

  @Post(':id/convocation/send')
  sendConvocation(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() dto: SendConvocationDto,
  ) {
    return this.convocation.send(coopId, id, dto);
  }

  @Get(':id/convocation/status')
  convocationStatus(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.convocation.listStatus(coopId, id);
  }

  @Get(':id/convocation/email-preview')
  emailPreview(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Query('shareholderId') shareholderId: string,
  ) {
    return this.convocation.previewEmail(coopId, id, shareholderId);
  }

  @Post(':id/convocation/send-test')
  sendTestConvocation(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
    @Body('to') to?: string,
  ) {
    return this.convocation.sendTest(coopId, id, to ?? user.email);
  }

  @Post(':id/convocation/reminder')
  sendReminderNow(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.convocation.sendReminderNow(coopId, id);
  }

  @Post(':id/kiosk/start')
  startKiosk(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.kiosk.startSession(coopId, id, user.id);
  }

  @Post(':id/kiosk/:sessionId/end')
  endKiosk(@Param('coopId') coopId: string, @Param('sessionId') sessionId: string) {
    return this.kiosk.endSession(coopId, sessionId);
  }

  @Post(':id/attendance/:shareholderId/check-in')
  checkInAttendance(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('shareholderId') shareholderId: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.attendance.checkIn(coopId, id, shareholderId, user.id);
  }

  @Post(':id/attendance/:shareholderId/undo')
  undoCheckInAttendance(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('shareholderId') shareholderId: string,
  ) {
    return this.attendance.undo(coopId, id, shareholderId);
  }

  @Patch(':id/attendance/:shareholderId')
  updateAttendanceRsvp(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('shareholderId') shareholderId: string,
    @Body() dto: RsvpUpdateDto,
  ) {
    return this.rsvp.updateRsvpForShareholder(
      coopId,
      id,
      shareholderId,
      dto.status,
      dto.delegateShareholderId,
    );
  }

  @Get(':id/live-attendance')
  liveAttendance(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.attendance.liveState(coopId, id);
  }

  @Get(':id/attendance')
  listAttendance(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.attendance.list(coopId, id);
  }

  @Get(':id/minutes')
  getMinutes(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.minutes.get(coopId, id);
  }

  @Post(':id/minutes/generate')
  generateMinutes(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.minutes.generateDraft(coopId, id);
  }

  @Patch(':id/minutes')
  updateMinutes(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() dto: UpdateMinutesDto,
  ) {
    return this.minutes.update(coopId, id, dto.content);
  }

  @Post(':id/minutes/finalize')
  finalizeMinutes(@Param('coopId') coopId: string, @Param('id') id: string) {
    // Only marks the minutes finalized (empty PDF url); no PDF is generated and they stay editable.
    return this.minutes.finalize(coopId, id, '');
  }

  @Post(':id/minutes/upload-signed')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        signedByName: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async uploadSignedMinutes(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('signedByName') signedByName: string,
  ) {
    if (!file || !file.buffer) throw new BadRequestException('No file');
    if (file.mimetype !== 'application/pdf') throw new BadRequestException('PDF required');
    // Verify the meeting exists in this coop BEFORE touching the filesystem: `id` comes from the
    // URL (Express decodes %2F), so an unverified id could escape uploads/minutes.
    // get() returns null when no minutes were generated yet; stop before writing an orphan file.
    if (!(await this.minutes.get(coopId, id))) throw new NotFoundException('Minutes not found');
    const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
    const dir = path.join(UPLOAD_DIR, 'minutes', id);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const stored = `${randomUUID()}-signed.pdf`;
    fs.writeFileSync(path.join(dir, stored), file.buffer);
    const url = `/uploads/minutes/${id}/${stored}`;
    return this.minutes.uploadSigned(coopId, id, url, signedByName);
  }

  @Get(':id/attendance-sheet')
  async attendanceSheetPdf(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const buf = await this.pdf.attendanceSheet(coopId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="attendance-sheet.pdf"');
    res.send(buf);
  }

  @Get(':id/ballots')
  async ballotsPdf(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Query('quantity') quantity: string | undefined,
    @Res() res: Response,
  ) {
    const q = quantity ? parseInt(quantity, 10) : undefined;
    const buf = await this.pdf.ballotSheet(coopId, id, Number.isFinite(q) ? q : undefined);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="stembiljetten.pdf"');
    res.send(buf);
  }

  @Get(':id/convocation/preview')
  async previewConvocation(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Query('shareholderId') shId: string,
    @Res() res: Response,
  ) {
    const buf = await this.pdf.convocation(coopId, id, shId);
    res.setHeader('Content-Type', 'application/pdf');
    res.send(buf);
  }

  @Get(':id/minutes/pdf')
  async minutesPdf(@Param('coopId') coopId: string, @Param('id') id: string, @Res() res: Response) {
    const buf = await this.pdf.minutes(coopId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="minutes.pdf"');
    res.send(buf);
  }

  @Post(':id/documents')
  @ApiOperation({ summary: 'Upload a meeting document (PDF)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        displayName: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  uploadDocument(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: UploadMeetingDocumentDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.documents.upload(coopId, id, file, body.displayName, user.id);
  }

  @Get(':id/documents')
  listDocuments(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.documents.list(coopId, id);
  }

  @Patch(':id/documents/:docId')
  updateDocument(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Body() body: UpdateMeetingDocumentDto,
  ) {
    return this.documents.update(coopId, id, docId, body);
  }

  @Delete(':id/documents/:docId')
  removeDocument(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    return this.documents.remove(coopId, id, docId);
  }

  @Get(':id/documents-email')
  getDocumentsEmailDraft(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.documents.getEmailDraft(coopId, id);
  }

  @Patch(':id/documents-email')
  updateDocumentsEmailDraft(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Body() body: UpdateDocumentsEmailDraftDto,
  ) {
    return this.documents.updateEmailDraft(coopId, id, body);
  }

  @Get(':id/documents-email/preview')
  previewDocumentsEmail(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @Query('shareholderId') shareholderId: string,
  ) {
    return this.documents.previewEmail(coopId, id, shareholderId);
  }

  @Post(':id/documents-email/send')
  sendDocumentsEmail(
    @Param('coopId') coopId: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.documents.sendEmail(coopId, id, user.id);
  }

  @Get(':id/rsvp/attendance-statuses')
  listAttendanceStatuses(@Param('coopId') coopId: string, @Param('id') id: string) {
    return this.documents.listAttendanceStatuses(coopId, id);
  }
}
