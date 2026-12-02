import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';
import { ConvocationService } from './convocation.service';
import { ConvocationProcessor } from './convocation.processor';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { EmailProcessor } from '../email/email.processor';
import { MeetingPdfService } from './pdf.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { ENTITLEMENT, withPlan } from '../../test-utils/pro-entitlement';

// Stub fs so the service's write-to-UPLOAD_DIR side-effect doesn't actually
// touch the filesystem during unit tests.
jest.mock('fs', () => ({
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  writeFileSync: jest.fn(),
}));

// Stub the pdf.service module so jest doesn't try to evaluate @react-pdf/renderer's
// ESM entry point (which trips ts-jest). The DI token is what we depend on; the
// concrete class never runs in unit tests.
jest.mock('./pdf.service', () => ({
  MeetingPdfService: class MeetingPdfService {},
}));

describe('ConvocationService', () => {
  let service: ConvocationService;
  let prisma: any;
  let emailService: any;
  let emailProcessor: any;
  let pdfService: any;
  let convocationQueue: any;

  const FAR_FUTURE = new Date(Date.now() + 30 * 24 * 3600 * 1000);

  function makeMeeting(overrides: Record<string, any> = {}) {
    return {
      id: 'm1',
      coopId: 'c1',
      status: 'DRAFT',
      scheduledAt: FAR_FUTURE,
      title: 'AGM 2026',
      location: 'Brussels',
      agendaItems: [],
      coop: { name: 'Co', minConvocationDays: 15 },
      convocationSentAt: null,
      customSubject: null,
      customBody: null,
      ...overrides,
    };
  }

  beforeEach(async () => {
    emailService = { send: jest.fn().mockResolvedValue(undefined) };
    emailProcessor = { renderTemplate: jest.fn().mockReturnValue('<html>preview</html>') };
    pdfService = { convocation: jest.fn().mockResolvedValue(Buffer.from('pdf-bytes')) };
    convocationQueue = { add: jest.fn().mockResolvedValue(undefined) };
    prisma = {
      meeting: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
      coop: { findUnique: jest.fn().mockResolvedValue({ logoUrl: null }) },
      channel: { findFirst: jest.fn().mockResolvedValue(null) },
      shareholder: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      meetingAttendance: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest
          .fn()
          .mockImplementation(({ create }) => Promise.resolve({ rsvpToken: create.rsvpToken })),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ConvocationService,
        AppUrlService,
        { provide: PrismaService, useValue: prisma },
        { provide: EmailService, useValue: emailService },
        { provide: EmailProcessor, useValue: emailProcessor },
        { provide: MeetingPdfService, useValue: pdfService },
        { provide: getQueueToken('meetings-convocation'), useValue: convocationQueue },
      ],
    }).compile();
    service = moduleRef.get(ConvocationService);
  });

  describe('previewEmail — hideBranding (CD-11)', () => {
    beforeEach(() => {
      prisma.shareholder.findUnique.mockResolvedValue({
        id: 's1',
        firstName: 'Jan',
        lastName: 'P',
        email: 'a@b.be',
        coopId: 'c1',
        user: null,
      });
    });

    it.each([
      ['PROFESSIONAL', true, true, withPlan('PROFESSIONAL')],
      ['PROFESSIONAL', false, false, withPlan('PROFESSIONAL')],
      ['ESSENTIALS', true, false, withPlan('ESSENTIALS')],
      ['lapsed PROFESSIONAL', true, false, ENTITLEMENT.proLapsed],
      ['PROFESSIONAL with expired trial', true, false, ENTITLEMENT.proTrialExpired],
    ])(
      'plan %s with stored %s renders with hideBranding %s',
      async (_label, stored, expected, entitlement) => {
        prisma.meeting.findUnique.mockResolvedValue(
          makeMeeting({ coop: { name: 'Co', ...entitlement, hideBranding: stored } }),
        );

        await service.previewEmail('c1', 'm1', 's1');

        expect(emailProcessor.renderTemplate.mock.calls[0][3]).toEqual({ hideBranding: expected });
      },
    );
  });

  describe('notice-period validation', () => {
    it('rejects convocation less than the coop-configured minimum days without override', async () => {
      const scheduledAt = new Date(Date.now() + 10 * 24 * 3600 * 1000);
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting({ scheduledAt }));
      await expect(service.send('c1', 'm1', { confirmShortNotice: false })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('honors a custom per-coop minConvocationDays (e.g. Bronsgroen at 14)', async () => {
      // 14 days away passes the check for a coop configured with min=14.
      const scheduledAt = new Date(Date.now() + 14 * 24 * 3600 * 1000 + 60_000);
      prisma.meeting.findUnique.mockResolvedValue(
        makeMeeting({ scheduledAt, coop: { name: 'Co', minConvocationDays: 14 } }),
      );
      // Empty shareholder list — focus is the threshold, not the send.
      prisma.shareholder.findMany.mockResolvedValue([]);
      await expect(service.send('c1', 'm1', {})).resolves.toBeDefined();
    });

    it('rejects a 14-day-away convocation when the coop requires the WVV-default 15', async () => {
      const scheduledAt = new Date(Date.now() + 14 * 24 * 3600 * 1000);
      prisma.meeting.findUnique.mockResolvedValue(
        makeMeeting({ scheduledAt, coop: { name: 'Co', minConvocationDays: 15 } }),
      );
      await expect(service.send('c1', 'm1', {})).rejects.toThrow(BadRequestException);
    });

    it('allows short notice if confirmed (no shareholders = not marked CONVOKED)', async () => {
      const scheduledAt = new Date(Date.now() + 10 * 24 * 3600 * 1000);
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting({ scheduledAt }));
      prisma.shareholder.findMany.mockResolvedValue([]);
      // processSend is where the actual work runs; short notice is allowed by
      // the time the job is processed (the queue carries confirmShortNotice).
      const result = await service.processSend('c1', 'm1', { confirmShortNotice: true });
      // No shareholders to send to → returns alreadySent for empty needsSend set.
      expect(prisma.meeting.update).not.toHaveBeenCalled();
      expect(result).toEqual({ alreadySent: true });
    });
  });

  describe('send() enqueues the convocation job', () => {
    it('enqueues a send job and returns { queued: true } after validation passes', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());

      const result = await service.send('c1', 'm1', { confirmShortNotice: true });

      expect(result).toEqual({ queued: true });
      expect(convocationQueue.add).toHaveBeenCalledTimes(1);
      const [name, data, jobOpts] = convocationQueue.add.mock.calls[0];
      expect(name).toBe('send');
      expect(data).toEqual({
        coopId: 'c1',
        meetingId: 'm1',
        opts: { confirmShortNotice: true },
      });
      expect(jobOpts).toEqual(
        expect.objectContaining({
          attempts: 2,
          backoff: { type: 'exponential', delay: 60_000 },
          removeOnComplete: true,
          removeOnFail: 200,
        }),
      );
      // No heavy work should run synchronously in the request thread.
      expect(prisma.shareholder.findMany).not.toHaveBeenCalled();
      expect(emailService.send).not.toHaveBeenCalled();
    });

    it('throws short-notice validation synchronously and does NOT enqueue', async () => {
      const scheduledAt = new Date(Date.now() + 10 * 24 * 3600 * 1000);
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting({ scheduledAt }));

      await expect(service.send('c1', 'm1', { confirmShortNotice: false })).rejects.toThrow(
        BadRequestException,
      );
      expect(convocationQueue.add).not.toHaveBeenCalled();
    });
  });

  describe('retry safety', () => {
    it('returns alreadySent when every shareholder has convocationSentAt set', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
      ]);
      prisma.meetingAttendance.findMany.mockResolvedValue([
        { shareholderId: 's1', rsvpToken: 'tok-s1', convocationSentAt: new Date() },
      ]);

      const res = await service.processSend('c1', 'm1', {});

      expect(res).toEqual({ alreadySent: true });
      expect(emailService.send).not.toHaveBeenCalled();
      expect(prisma.meetingAttendance.upsert).not.toHaveBeenCalled();
    });

    it('re-sends only to shareholders without convocationSentAt (partial-failure recovery)', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
        { id: 's2', email: 'b@x.com', user: null, firstName: 'B', lastName: 'X' },
        { id: 's3', email: 'c@x.com', user: null, firstName: 'C', lastName: 'X' },
      ]);
      // s1 already mailed; s2 and s3 are still pending (e.g. previous send failed for them).
      prisma.meetingAttendance.findMany.mockResolvedValue([
        { shareholderId: 's1', rsvpToken: 'tok-s1', convocationSentAt: new Date() },
        { shareholderId: 's2', rsvpToken: 'tok-s2', convocationSentAt: null },
        { shareholderId: 's3', rsvpToken: 'tok-s3', convocationSentAt: null },
      ]);

      const res = await service.processSend('c1', 'm1', {});
      const sent = (res as any).sent as Array<{ to: string; shareholderIds: string[] }>;

      expect(sent.map((s) => s.to).sort()).toEqual(['b@x.com', 'c@x.com']);
      expect(emailService.send).toHaveBeenCalledTimes(2);
      expect(prisma.meetingAttendance.upsert).not.toHaveBeenCalled(); // existing attendances reused
    });

    it('preserves existing rsvpToken on retry — does not rotate it', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
      ]);
      prisma.meetingAttendance.findMany.mockResolvedValue([
        { shareholderId: 's1', rsvpToken: 'persisted-token', convocationSentAt: null },
      ]);

      await service.processSend('c1', 'm1', {});

      expect(prisma.meetingAttendance.upsert).not.toHaveBeenCalled();
      const sentCall = emailService.send.mock.calls[0][0];
      expect(sentCall.templateData.rsvpUrl).toContain('persisted-token');
    });

    it('marks convocationSentAt for all shareholders in a successfully-mailed inbox group', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: null, user: { email: 'shared@x.com' }, firstName: 'A', lastName: '' },
        { id: 's2', email: null, user: { email: 'shared@x.com' }, firstName: 'B', lastName: '' },
      ]);
      // No prior attendances → both will be created fresh.
      prisma.meetingAttendance.findMany.mockResolvedValue([]);

      await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(prisma.meetingAttendance.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { meetingId: 'm1', shareholderId: { in: expect.arrayContaining(['s1', 's2']) } },
          data: { convocationSentAt: expect.any(Date) },
        }),
      );
    });

    it('does not mark convocationSentAt when the email send throws', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
      ]);
      prisma.meetingAttendance.findMany.mockResolvedValue([]);
      emailService.send.mockRejectedValueOnce(new Error('SMTP exploded'));

      const res = await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(prisma.meetingAttendance.updateMany).not.toHaveBeenCalled();
      const failures = (res as any).failures;
      expect(failures).toHaveLength(1);
      expect(failures[0].to).toBe('a@x.com');
      // All-fail → meeting NOT marked CONVOKED so admin can retry.
      expect(prisma.meeting.update).not.toHaveBeenCalled();
    });
  });

  describe('link URLs', () => {
    const ORIGINAL_FRONTEND_URL = process.env.FRONTEND_URL;
    afterEach(() => {
      if (ORIGINAL_FRONTEND_URL === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = ORIGINAL_FRONTEND_URL;
    });

    it('builds the RSVP link and absolute logo URL from FRONTEND_URL, byte for byte', async () => {
      // Trailing slash kept on purpose: the RSVP link never trimmed it, the logo helper does.
      process.env.FRONTEND_URL = 'https://opencoop.test/';
      prisma.coop.findUnique.mockResolvedValue({ logoUrl: '/uploads/logos/x.png' });
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
      ]);
      prisma.meetingAttendance.findMany.mockResolvedValue([
        { shareholderId: 's1', rsvpToken: 'persisted-token', convocationSentAt: null },
      ]);

      await service.processSend('c1', 'm1', {});

      const data = emailService.send.mock.calls[0][0].templateData;
      expect(data.rsvpUrl).toBe('https://opencoop.test//meetings/rsvp/persisted-token');
      expect(data.coopLogoUrl).toBe('https://opencoop.test/uploads/logos/x.png');
    });

    it('prepends a slash to a logo path without one and keeps absolute logo URLs', async () => {
      process.env.FRONTEND_URL = 'https://opencoop.test';
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X' },
      ]);
      prisma.meetingAttendance.findMany.mockResolvedValue([
        { shareholderId: 's1', rsvpToken: 'tok', convocationSentAt: null },
      ]);

      prisma.coop.findUnique.mockResolvedValue({ logoUrl: 'uploads/x.png' });
      await service.processSend('c1', 'm1', {});
      expect(emailService.send.mock.calls[0][0].templateData.coopLogoUrl).toBe(
        'https://opencoop.test/uploads/x.png',
      );
      expect(emailService.send.mock.calls[0][0].templateData.rsvpUrl).toBe(
        'https://opencoop.test/meetings/rsvp/tok',
      );
    });

    it('uses the local default when FRONTEND_URL is unset (reminder now)', async () => {
      delete process.env.FRONTEND_URL;
      prisma.meeting.findUnique.mockResolvedValue({
        id: 'm1',
        coopId: 'c1',
        title: 'AGM 2026',
        scheduledAt: FAR_FUTURE,
      });
      prisma.meetingAttendance.findMany.mockResolvedValue([
        {
          rsvpToken: 'token-s1',
          shareholderId: 's1',
          shareholder: { email: 'jan@x.com', user: null, firstName: 'Jan', lastName: 'A' },
        },
      ]);

      await service.sendReminderNow('c1', 'm1');

      expect(emailService.send.mock.calls[0][0].templateData.rsvpUrl).toBe(
        'http://localhost:3002/meetings/rsvp/token-s1',
      );
    });
  });

  describe('sendReminderNow with shared households', () => {
    function makeMeetingForReminder(overrides: Record<string, any> = {}) {
      return {
        id: 'm1',
        coopId: 'c1',
        title: 'AGM 2026',
        scheduledAt: FAR_FUTURE,
        ...overrides,
      };
    }

    it('sends one email per distinct inbox when multiple shareholders share a User', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeetingForReminder());
      prisma.meetingAttendance.findMany.mockResolvedValue([
        {
          rsvpToken: 'token-s1',
          shareholderId: 's1',
          shareholder: {
            email: null,
            user: { email: 'jan@x.com', preferredLanguage: 'fr' },
            firstName: 'Jan',
            lastName: 'A',
          },
        },
        {
          rsvpToken: 'token-s2',
          shareholderId: 's2',
          shareholder: {
            email: null,
            user: { email: 'jan@x.com', preferredLanguage: 'nl' },
            firstName: 'Jan',
            lastName: 'B',
          },
        },
        {
          rsvpToken: 'token-s3',
          shareholderId: 's3',
          shareholder: {
            email: null,
            user: { email: 'piet@x.com', preferredLanguage: null },
            firstName: 'Piet',
            lastName: 'C',
          },
        },
      ]);

      const result = await service.sendReminderNow('c1', 'm1');

      expect(emailService.send).toHaveBeenCalledTimes(2);
      expect(result.sent).toBe(2);

      const recipients = emailService.send.mock.calls.map((c: any[]) => c[0].to).sort();
      expect(recipients).toEqual(['jan@x.com', 'piet@x.com']);

      const janCall = emailService.send.mock.calls.find((c: any[]) => c[0].to === 'jan@x.com');
      expect(janCall[0].templateData.rsvpUrl).toContain('token-s1');
      expect(janCall[0].templateData.language).toBe('fr');

      const pietCall = emailService.send.mock.calls.find((c: any[]) => c[0].to === 'piet@x.com');
      expect(pietCall[0].templateData.language).toBe('nl');
    });

    it('passes the whole days until the meeting to the template', async () => {
      const in3Days = new Date(Date.now() + 2.5 * 86_400_000);
      prisma.meeting.findUnique.mockResolvedValue(makeMeetingForReminder({ scheduledAt: in3Days }));
      prisma.meetingAttendance.findMany.mockResolvedValue([
        {
          rsvpToken: 't1',
          shareholderId: 's1',
          shareholder: { email: 'a@x.com', user: null, firstName: 'A', lastName: 'B' },
        },
      ]);

      await service.sendReminderNow('c1', 'm1');

      expect(emailService.send.mock.calls[0][0].templateData.daysUntil).toBe(3);
    });

    it('skips postal-only shareholders in reminders', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeetingForReminder());
      prisma.meetingAttendance.findMany.mockResolvedValue([
        {
          rsvpToken: 'token-s1',
          shareholderId: 's1',
          shareholder: { email: 'real@x.com', user: null, firstName: 'Real', lastName: 'Person' },
        },
        {
          rsvpToken: 'token-s2',
          shareholderId: 's2',
          shareholder: { email: null, user: null, firstName: 'Postal', lastName: 'Only' },
        },
      ]);

      const result = await service.sendReminderNow('c1', 'm1');

      expect(emailService.send).toHaveBeenCalledTimes(1);
      expect(result.sent).toBe(1);
      expect(emailService.send.mock.calls[0][0].to).toBe('real@x.com');
    });
  });

  describe('sendConvocation with shared households', () => {
    it('sends one email per distinct User when multiple shareholders share a User', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        {
          id: 's1',
          email: null,
          user: { email: 'jan@x.com' },
          firstName: 'Jan',
          lastName: 'A',
          coopId: 'c1',
        },
        {
          id: 's2',
          email: null,
          user: { email: 'jan@x.com' },
          firstName: 'Jan',
          lastName: 'B',
          coopId: 'c1',
        },
        {
          id: 's3',
          email: null,
          user: { email: 'piet@x.com' },
          firstName: 'Piet',
          lastName: 'C',
          coopId: 'c1',
        },
      ]);

      const result = await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(result).toHaveProperty('sent');
      const sent = (result as any).sent as Array<{ to: string; shareholderIds: string[] }>;
      expect(sent).toHaveLength(2);

      const recipients = sent.map((s) => s.to).sort();
      expect(recipients).toEqual(['jan@x.com', 'piet@x.com']);

      const jansEmail = sent.find((s) => s.to === 'jan@x.com')!;
      expect(jansEmail.shareholderIds).toHaveLength(2);
      expect(jansEmail.shareholderIds.sort()).toEqual(['s1', 's2']);

      expect(emailService.send).toHaveBeenCalledTimes(2);
    });

    it('attaches a per-shareholder PDF for each member of an inbox group', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        {
          id: 's1',
          email: null,
          user: { email: 'jan@x.com' },
          firstName: 'Jan',
          lastName: 'A',
          coopId: 'c1',
        },
        {
          id: 's2',
          email: null,
          user: { email: 'jan@x.com' },
          firstName: 'Jan',
          lastName: 'B',
          coopId: 'c1',
        },
      ]);

      await service.processSend('c1', 'm1', { confirmShortNotice: true });

      // Two shareholders sharing one inbox => one email with two attachments
      expect(emailService.send).toHaveBeenCalledTimes(1);
      const call = emailService.send.mock.calls[0][0];
      expect(call.attachments).toHaveLength(2);
      expect(call.attachments.map((a: any) => a.filename).sort()).toEqual([
        'oproeping-Jan-A.pdf',
        'oproeping-Jan-B.pdf',
      ]);
      // pdf.service called once per shareholder
      expect(pdfService.convocation).toHaveBeenCalledTimes(2);
    });

    it('still sends email when PDF generation fails for a shareholder', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        { id: 's1', email: 'a@x.com', user: null, firstName: 'A', lastName: 'X', coopId: 'c1' },
      ]);
      pdfService.convocation.mockRejectedValueOnce(new Error('renderToBuffer crashed'));

      const res = await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(emailService.send).toHaveBeenCalledTimes(1);
      const call = emailService.send.mock.calls[0][0];
      expect(call.attachments).toBeUndefined(); // none successfully generated
      expect((res as any).sent).toHaveLength(1);
    });

    it('passes the primary shareholder preferred language to the convocation template', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        {
          id: 's1',
          email: null,
          user: { email: 'jan@x.com', preferredLanguage: 'fr' },
          firstName: 'Jan',
          lastName: 'A',
          coopId: 'c1',
        },
      ]);

      await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(prisma.shareholder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            user: { select: { email: true, preferredLanguage: true } },
          }),
        }),
      );
      expect(emailService.send).toHaveBeenCalledTimes(1);
      expect(emailService.send.mock.calls[0][0].templateData.language).toBe('fr');
    });

    it('falls back to Dutch when the primary shareholder has no preferred language', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        {
          id: 's1',
          email: null,
          user: { email: 'jan@x.com', preferredLanguage: null },
          firstName: 'Jan',
          lastName: 'A',
          coopId: 'c1',
        },
      ]);

      await service.processSend('c1', 'm1', { confirmShortNotice: true });

      expect(emailService.send).toHaveBeenCalledTimes(1);
      expect(emailService.send.mock.calls[0][0].templateData.language).toBe('nl');
    });

    it('skips attendees whose shareholders have no resolvable email (postal-only)', async () => {
      prisma.meeting.findUnique.mockResolvedValue(makeMeeting());
      prisma.shareholder.findMany.mockResolvedValue([
        {
          id: 's1',
          email: 'real@x.com',
          user: null,
          firstName: 'Real',
          lastName: 'Person',
          coopId: 'c1',
        },
        { id: 's2', email: null, user: null, firstName: 'Postal', lastName: 'Only', coopId: 'c1' },
        {
          id: 's3',
          email: null,
          user: { email: null },
          firstName: 'Also',
          lastName: 'Postal',
          coopId: 'c1',
        },
      ]);

      const result = await service.processSend('c1', 'm1', { confirmShortNotice: true });
      const sent = (result as any).sent as Array<{ to: string; shareholderIds: string[] }>;

      expect(sent.map((s) => s.to)).not.toContain(null);
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe('real@x.com');
      expect(emailService.send).toHaveBeenCalledTimes(1);
    });
  });

  describe('ConvocationProcessor', () => {
    it('calls processSend with the job data and returns its result', async () => {
      const processSend = jest
        .fn()
        .mockResolvedValue({ alreadySent: false, sent: [], failures: [] });
      const processor = new ConvocationProcessor({ processSend } as any);

      const job: any = {
        attemptsMade: 0,
        data: { coopId: 'c1', meetingId: 'm1', opts: { confirmShortNotice: true } },
      };
      const result = await processor.send(job);

      expect(processSend).toHaveBeenCalledWith('c1', 'm1', { confirmShortNotice: true });
      expect(result).toEqual({ alreadySent: false, sent: [], failures: [] });
    });

    it('defaults opts to {} when the job omits them', async () => {
      const processSend = jest.fn().mockResolvedValue({ alreadySent: true });
      const processor = new ConvocationProcessor({ processSend } as any);

      await processor.send({ attemptsMade: 1, data: { coopId: 'c1', meetingId: 'm1' } } as any);

      expect(processSend).toHaveBeenCalledWith('c1', 'm1', {});
    });

    it('re-throws so Bull retries when processSend fails', async () => {
      const processSend = jest.fn().mockRejectedValue(new Error('worker boom'));
      const processor = new ConvocationProcessor({ processSend } as any);

      await expect(
        processor.send({ attemptsMade: 0, data: { coopId: 'c1', meetingId: 'm1' } } as any),
      ).rejects.toThrow('worker boom');
    });
  });
});
