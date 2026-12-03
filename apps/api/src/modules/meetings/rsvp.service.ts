import {
  Injectable,
  NotFoundException,
  BadRequestException,
  HttpException,
  Logger,
  ForbiddenException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { AppUrlService, CoopUrlRef } from '../../common/urls/app-url.service';
import { EmailService } from '../email/email.service';
import { ProxiesService } from './proxies.service';
import { IcsService } from './ics.service';
import { resolveShareholderEmail } from '../shareholders/shareholder-email.resolver';
import { matchByName } from './proxy-name-matcher';
import { platformFromAddress } from '../email/sender-domain';
import { PRO_ENTITLEMENT_SELECT } from '../custom-domains/pro-entitlement';
import { RSVPStatus } from '@opencoop/database';

@Injectable()
export class RsvpService {
  private readonly logger = new Logger(RsvpService.name);

  constructor(
    private prisma: PrismaService,
    private proxies: ProxiesService,
    private email: EmailService,
    private ics: IcsService,
    private readonly urls: AppUrlService,
  ) {}

  async resolveToken(token: string) {
    const attendance = await this.prisma.meetingAttendance.findUnique({
      where: { rsvpToken: token },
      include: {
        shareholder: {
          include: {
            user: { select: { email: true, preferredLanguage: true } },
          },
        },
        meeting: {
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                logoUrl: true,
                coopEmail: true,
                ...PRO_ENTITLEMENT_SELECT,
                hideBranding: true,
              },
            },
            agendaItems: {
              orderBy: { order: 'asc' },
              include: { resolution: true, attachments: true },
            },
          },
        },
      },
    });
    if (!attendance) throw new NotFoundException('RSVP link invalid or expired');
    if (attendance.rsvpTokenExpires < new Date()) {
      throw new BadRequestException('RSVP link expired');
    }
    return attendance;
  }

  async updateRsvp(token: string, status: RSVPStatus, delegateShareholderId?: string) {
    const attendance = await this.resolveToken(token);
    return this.persistRsvp(attendance, status, delegateShareholderId);
  }

  async updateRsvpForShareholder(
    coopId: string,
    meetingId: string,
    shareholderId: string,
    status: RSVPStatus,
    delegateShareholderId?: string,
  ) {
    const attendance = await this.prisma.meetingAttendance.findUnique({
      where: { meetingId_shareholderId: { meetingId, shareholderId } },
      include: {
        shareholder: {
          include: {
            user: { select: { email: true, preferredLanguage: true } },
          },
        },
        meeting: {
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                logoUrl: true,
                coopEmail: true,
                ...PRO_ENTITLEMENT_SELECT,
                hideBranding: true,
              },
            },
            agendaItems: {
              orderBy: { order: 'asc' },
              include: { resolution: true, attachments: true },
            },
          },
        },
      },
    });
    if (!attendance) throw new NotFoundException('Shareholder is not on the attendance list');
    if (attendance.meeting.coopId !== coopId) {
      throw new ForbiddenException('Meeting does not belong to this coop');
    }

    return this.persistRsvp(attendance, status, delegateShareholderId);
  }

  private async persistRsvp(
    attendance: Awaited<ReturnType<RsvpService['resolveToken']>>,
    status: RSVPStatus,
    delegateShareholderId?: string,
  ) {
    if (status === RSVPStatus.PROXY) {
      if (!delegateShareholderId) {
        throw new BadRequestException('Delegate required for PROXY RSVP');
      }
      // Idempotent: if a non-revoked proxy already exists for this grantor, skip create.
      const existing = await this.prisma.proxy.findFirst({
        where: {
          meetingId: attendance.meetingId,
          grantorShareholderId: attendance.shareholderId,
          revokedAt: null,
        },
      });
      if (!existing) {
        await this.proxies.create(
          attendance.meeting.coopId,
          attendance.meetingId,
          attendance.shareholderId,
          delegateShareholderId,
        );
      } else if (existing.delegateShareholderId !== delegateShareholderId) {
        // Replace delegate: revoke existing, create new (subject to per-person cap on the new delegate).
        await this.prisma.proxy.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });
        await this.proxies.create(
          attendance.meeting.coopId,
          attendance.meetingId,
          attendance.shareholderId,
          delegateShareholderId,
        );
      }
    } else {
      await this.prisma.proxy.updateMany({
        where: {
          meetingId: attendance.meetingId,
          grantorShareholderId: attendance.shareholderId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    }

    const updated = await this.prisma.meetingAttendance.update({
      where: { id: attendance.id },
      data: { rsvpStatus: status, rsvpAt: new Date() },
    });

    // Fire-and-forget confirmation email. The RSVP itself is already persisted;
    // a failure here (no inbox, ICS write error, queue down) shouldn't roll
    // back the user's response.
    void this.sendConfirmation(attendance, status, delegateShareholderId).catch((err) => {
      this.logger.warn(
        `RSVP confirmation email failed for attendance ${attendance.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    return updated;
  }

  /**
   * Send a confirmation email after the shareholder responds. ATTENDING and
   * PROXY get an `.ics` attachment so the meeting lands in their calendar;
   * ABSENT just gets a receipt. Postal-only shareholders are skipped.
   */
  private async sendConfirmation(
    attendance: Awaited<ReturnType<RsvpService['resolveToken']>>,
    status: RSVPStatus,
    delegateShareholderId?: string,
  ) {
    const recipient = resolveShareholderEmail(attendance.shareholder);
    if (!recipient) return; // postal-only — skip

    const language = attendance.shareholder.user?.preferredLanguage ?? 'nl';
    const shareholderName =
      `${attendance.shareholder.firstName ?? ''} ${attendance.shareholder.lastName ?? ''}`.trim();

    let delegateName = '';
    if (status === RSVPStatus.PROXY && delegateShareholderId) {
      const delegate = await this.prisma.shareholder.findUnique({
        where: { id: delegateShareholderId },
        select: { firstName: true, lastName: true },
      });
      if (delegate) {
        delegateName = `${delegate.firstName ?? ''} ${delegate.lastName ?? ''}`.trim();
      }
    }

    let attachments: Array<{ filename: string; path: string }> | undefined;
    if (status === RSVPStatus.ATTENDING || status === RSVPStatus.PROXY) {
      try {
        const icsPath = this.writeMeetingIcs(attendance.meeting);
        attachments = [{ filename: 'agenda.ics', path: icsPath }];
      } catch (err) {
        this.logger.warn(
          `ICS write failed for meeting ${attendance.meetingId}: ${err instanceof Error ? err.message : String(err)} — sending without attachment`,
        );
      }
    }

    // The default Channel's primaryColor is the brand color; falls back to
    // platform blue so the email isn't unstyled if no default channel exists.
    const defaultChannel = await this.prisma.channel.findFirst({
      where: { coopId: attendance.meeting.coopId, isDefault: true, active: true },
      select: { primaryColor: true },
    });

    await this.email.send({
      coopId: attendance.meeting.coopId,
      to: recipient,
      subject: `${attendance.meeting.coop.name} — ${attendance.meeting.title}`,
      templateKey: 'meeting-rsvp-confirmation',
      templateData: {
        shareholderName,
        meetingTitle: attendance.meeting.title,
        meetingDate: attendance.meeting.scheduledAt.toISOString(),
        meetingLocation: attendance.meeting.location ?? '',
        rsvpStatus: status,
        delegateName,
        rsvpUrl: this.urls.link(attendance.meeting.coop, `/meetings/rsvp/${attendance.rsvpToken}`),
        coopName: attendance.meeting.coop.name,
        coopLogoUrl: this.toAbsoluteUrl(attendance.meeting.coop, attendance.meeting.coop.logoUrl),
        coopPrimaryColor: defaultChannel?.primaryColor ?? undefined,
        language,
      },
      attachments,
    });
  }

  /**
   * Resolve a possibly-relative URL (e.g. `/uploads/logos/x.png` from a
   * local file uploader) to an absolute URL. Email clients (Gmail, Outlook,
   * Apple Mail) won't render `<img src="/path">` because they have no base
   * URL — the message is rendered standalone in the inbox. Always prepend
   * FRONTEND_URL when the input doesn't already include a scheme.
   */
  private toAbsoluteUrl(coop: CoopUrlRef, maybeRelative: string | null | undefined): string {
    if (!maybeRelative) return '';
    if (/^https?:\/\//i.test(maybeRelative)) return maybeRelative;
    const base = this.urls.forCoop(coop);
    return `${base.replace(/\/$/, '')}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`;
  }

  /**
   * Generate (or refresh) the meeting's `.ics` file under UPLOAD_DIR. The file
   * is identical for every recipient — write once per meeting, reuse on every
   * subsequent RSVP confirmation.
   */
  private writeMeetingIcs(meeting: {
    id: string;
    title: string;
    scheduledAt: Date;
    durationMinutes: number;
    location: string | null;
    agendaItems: Array<{ order: number; title: string }>;
    coop: { name: string; coopEmail: string | null };
  }): string {
    const baseDir = process.env.UPLOAD_DIR || './uploads';
    const dir = path.join(baseDir, 'ics', meeting.id);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, 'meeting.ics');
    const content = this.ics.generate({
      uid: `meeting-${meeting.id}@opencoop.be`,
      // Prefix with coop name so it's identifiable in a busy calendar.
      title: `${meeting.coop.name} — ${meeting.title}`,
      start: meeting.scheduledAt,
      durationMinutes: meeting.durationMinutes,
      location: meeting.location ?? '',
      description: meeting.agendaItems.map((a) => `${a.order}. ${a.title}`).join('\n'),
      organizerName: meeting.coop.name,
      organizerEmail: meeting.coop.coopEmail ?? platformFromAddress(),
    });
    fs.writeFileSync(filePath, content);
    return filePath;
  }

  async resolveDelegate(
    token: string,
    firstName: string,
    lastName: string,
  ): Promise<{ delegateShareholderId: string; displayName: string }> {
    const attendance = await this.resolveToken(token);

    // Atomic increment + read; refuse before doing any matching work.
    const updated = await this.prisma.meetingAttendance.update({
      where: { id: attendance.id },
      data: { proxyResolveAttempts: { increment: 1 } },
    });
    if (updated.proxyResolveAttempts > 20) {
      throw new HttpException({ code: 'rate_limited' }, 429);
    }

    const candidates = await this.prisma.shareholder.findMany({
      where: {
        coopId: attendance.meeting.coopId,
        status: 'ACTIVE',
        id: { not: attendance.shareholderId },
      },
      select: { id: true, firstName: true, lastName: true },
    });

    const result = matchByName({ firstName, lastName }, candidates);
    if (result.kind === 'not_found') {
      throw new HttpException({ code: 'not_found' }, 404);
    }
    if (result.kind === 'ambiguous') {
      throw new HttpException({ code: 'ambiguous' }, 409);
    }

    // result.kind === 'unique' — check delegate cap before returning success
    const activeProxiesHeld = await this.prisma.proxy.count({
      where: {
        meetingId: attendance.meetingId,
        delegateShareholderId: result.candidate.id,
        revokedAt: null,
      },
    });
    if (activeProxiesHeld >= attendance.meeting.maxProxiesPerPerson) {
      throw new HttpException({ code: 'cap_reached' }, 400);
    }

    const displayName =
      `${result.candidate.firstName ?? ''} ${result.candidate.lastName ?? ''}`.trim();
    return { delegateShareholderId: result.candidate.id, displayName };
  }

  async attachSignedVolmacht(token: string, fileUrl: string) {
    const attendance = await this.resolveToken(token);
    const proxy = await this.prisma.proxy.findFirst({
      where: {
        meetingId: attendance.meetingId,
        grantorShareholderId: attendance.shareholderId,
        revokedAt: null,
      },
    });
    if (!proxy) throw new NotFoundException('No proxy on file for this shareholder');
    return this.prisma.proxy.update({
      where: { id: proxy.id },
      data: { signedFormUrl: fileUrl },
    });
  }
}
