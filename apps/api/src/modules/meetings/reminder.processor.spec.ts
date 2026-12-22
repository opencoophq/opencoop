import { MeetingStatus, RSVPStatus } from '@opencoop/database';
import { ReminderProcessor } from './reminder.processor';
import { AppUrlService } from '../../common/urls/app-url.service';

describe('ReminderProcessor', () => {
  let prisma: any;
  let email: any;
  let processor: ReminderProcessor;

  beforeEach(() => {
    prisma = {
      meeting: {
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    email = { send: jest.fn().mockResolvedValue(undefined) };
    processor = new ReminderProcessor(prisma, email, new AppUrlService());
  });

  it('sends scheduled meeting reminders in the user preferred language', async () => {
    const scheduledAt = new Date(Date.now() + 2.5 * 24 * 3600 * 1000);
    prisma.meeting.findMany.mockResolvedValue([
      {
        id: 'm1',
        coopId: 'c1',
        title: 'AGM 2026',
        scheduledAt,
        remindersSent: null,
        reminderDaysBefore: [3],
        attendances: [
          {
            rsvpToken: 'token-s1',
            shareholderId: 's1',
            shareholder: {
              email: null,
              user: { email: 'marie@example.com', preferredLanguage: 'fr' },
              firstName: 'Marie',
              lastName: 'Dupont',
            },
          },
        ],
      },
    ]);

    await processor.tick();

    expect(prisma.meeting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: MeetingStatus.CONVOKED,
          scheduledAt: { gt: expect.any(Date) },
        },
        include: expect.objectContaining({
          attendances: expect.objectContaining({
            where: { rsvpStatus: RSVPStatus.UNKNOWN },
            include: {
              shareholder: {
                select: {
                  email: true,
                  firstName: true,
                  lastName: true,
                  user: { select: { email: true, preferredLanguage: true } },
                },
              },
            },
          }),
        }),
      }),
    );
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send.mock.calls[0][0].templateData).toEqual(
      expect.objectContaining({
        language: 'fr',
        shareholderName: 'Marie Dupont',
      }),
    );
    expect(prisma.meeting.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'm1' },
      }),
    );
  });

  it('links the reminder to the RSVP page under FRONTEND_URL', async () => {
    const original = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://opencoop.test';
    try {
      prisma.meeting.findMany.mockResolvedValue([
        {
          id: 'm1',
          coopId: 'c1',
          title: 'AGM 2026',
          scheduledAt: new Date(Date.now() + 2.5 * 24 * 3600 * 1000),
          remindersSent: null,
          reminderDaysBefore: [3],
          attendances: [
            {
              rsvpToken: 'token-s1',
              shareholderId: 's1',
              shareholder: {
                email: 'jan@example.com',
                user: null,
                firstName: 'Jan',
                lastName: 'P',
              },
            },
          ],
        },
      ]);

      await processor.tick();

      expect(email.send.mock.calls[0][0].templateData.rsvpUrl).toBe(
        'https://opencoop.test/meetings/rsvp/token-s1',
      );
    } finally {
      if (original === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = original;
    }
  });

  it('falls back to Dutch when the user has no preferred language', async () => {
    const scheduledAt = new Date(Date.now() + 2.5 * 24 * 3600 * 1000);
    prisma.meeting.findMany.mockResolvedValue([
      {
        id: 'm1',
        coopId: 'c1',
        title: 'AGM 2026',
        scheduledAt,
        remindersSent: null,
        reminderDaysBefore: [3],
        attendances: [
          {
            rsvpToken: 'token-s1',
            shareholderId: 's1',
            shareholder: {
              email: 'fallback@example.com',
              user: null,
              firstName: 'Fallback',
              lastName: 'User',
            },
          },
        ],
      },
    ]);

    await processor.tick();

    expect(email.send.mock.calls[0][0].templateData.language).toBe('nl');
  });

  it('only loads meetings the loop would not skip as past (less than 24h ago or later)', async () => {
    prisma.meeting.findMany.mockResolvedValue([]);
    const before = Date.now();

    await processor.tick();

    const cutoff: Date = prisma.meeting.findMany.mock.calls[0][0].where.scheduledAt.gt;
    const dayMs = 24 * 3600 * 1000;
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - dayMs);
    expect(cutoff.getTime()).toBeLessThanOrEqual(Date.now() - dayMs);
  });
});
