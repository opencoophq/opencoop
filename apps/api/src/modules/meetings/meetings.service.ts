import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MeetingStatus } from '@opencoop/database';
import { formatRegisterDay, parseRegisterDay } from '../register/register-dates';
import { CreateMeetingDto } from './dto/create-meeting.dto';
import { UpdateMeetingDto } from './dto/update-meeting.dto';

/** recordDate as YYYY-MM-DD (MeetingDto), the form the API takes it in. */
function withRecordDay<T extends { recordDate: Date | null }>(
  meeting: T,
): Omit<T, 'recordDate'> & { recordDate: string | null } {
  return {
    ...meeting,
    recordDate: meeting.recordDate ? formatRegisterDay(meeting.recordDate) : null,
  };
}

/** The DTO value (YYYY-MM-DD, null, or absent) as the Prisma DATE value. */
function toRecordDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined || value === null) return value;
  return parseRegisterDay(value);
}

@Injectable()
export class MeetingsService {
  constructor(private prisma: PrismaService) {}

  async create(coopId: string, dto: CreateMeetingDto) {
    const meeting = await this.prisma.meeting.create({
      data: {
        coopId,
        type: dto.type,
        title: dto.title,
        scheduledAt: new Date(dto.scheduledAt),
        durationMinutes: dto.durationMinutes ?? 120,
        location: dto.location,
        format: dto.format,
        votingWeight: dto.votingWeight ?? 'PER_SHAREHOLDER',
        maxProxiesPerPerson: dto.maxProxiesPerPerson ?? 1,
        reminderDaysBefore: dto.reminderDaysBefore ?? [3],
        customSubject: dto.customSubject ?? undefined,
        customBody: dto.customBody ?? undefined,
        recordDate: toRecordDate(dto.recordDate) ?? null,
      },
    });
    return withRecordDay(meeting);
  }

  async list(coopId: string) {
    const meetings = await this.prisma.meeting.findMany({
      where: { coopId },
      orderBy: { scheduledAt: 'desc' },
      include: {
        agendaItems: { orderBy: { order: 'asc' } },
        _count: { select: { attendances: true, proxies: true } },
      },
    });
    return meetings.map(withRecordDay);
  }

  async get(coopId: string, id: string) {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id, coopId },
      include: {
        coop: { select: { minConvocationDays: true } },
        agendaItems: {
          orderBy: { order: 'asc' },
          include: { resolution: true, attachments: true },
        },
        // Only include attendances where the shareholder has actually
        // responded — the "RSVPs" counter on the admin overview should
        // reflect responses, not "everyone who got the convocation".
        attendances: {
          where: { rsvpStatus: { not: 'UNKNOWN' } },
          select: {
            id: true,
            shareholderId: true,
            rsvpStatus: true,
            rsvpAt: true,
          },
        },
      },
    });
    if (!meeting) throw new NotFoundException('Meeting not found');
    return withRecordDay(meeting);
  }

  async update(coopId: string, id: string, dto: UpdateMeetingDto) {
    await this.get(coopId, id);
    const meeting = await this.prisma.meeting.update({
      where: { id },
      data: {
        ...dto,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        recordDate: toRecordDate(dto.recordDate),
      },
    });
    return withRecordDay(meeting);
  }

  async delete(coopId: string, id: string) {
    const meeting = await this.get(coopId, id);
    if (meeting.status !== MeetingStatus.DRAFT) {
      throw new ForbiddenException(
        'Can only delete meetings in DRAFT status. Use cancel() instead.',
      );
    }
    return this.prisma.meeting.delete({ where: { id } });
  }

  async cancel(coopId: string, id: string, _reason: string) {
    await this.get(coopId, id);
    return this.prisma.meeting.update({
      where: { id },
      data: { status: MeetingStatus.CANCELLED },
    });
  }
}
