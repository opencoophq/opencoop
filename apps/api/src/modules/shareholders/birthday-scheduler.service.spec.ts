jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
  withIsolationScope: (fn: (scope: { setTag: jest.Mock }) => unknown) => fn({ setTag: jest.fn() }),
}));

import { BirthdaySchedulerService } from './birthday-scheduler.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { EmancipationService } from '../auth/emancipation.service';

describe('BirthdaySchedulerService email links', () => {
  const ORIGINAL_FRONTEND_URL = process.env.FRONTEND_URL;
  let prisma: {
    shareholder: { findMany: jest.Mock; update: jest.Mock };
    shareholderEmancipationToken: { findMany: jest.Mock; update: jest.Mock };
  };
  let email: {
    sendMinorTurnedAdultNotification: jest.Mock;
    sendParentMinorTurnedAdultNotification: jest.Mock;
    sendSetMinorEmailReminder: jest.Mock;
    sendMinorUpgradeReminder: jest.Mock;
  };
  let service: BirthdaySchedulerService;

  const coop = { id: 'c1', name: 'Coop', slug: 'coop' };

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://opencoop.test';
    prisma = {
      shareholder: { findMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
      shareholderEmancipationToken: {
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    email = {
      sendMinorTurnedAdultNotification: jest.fn().mockResolvedValue(undefined),
      sendParentMinorTurnedAdultNotification: jest.fn().mockResolvedValue(undefined),
      sendSetMinorEmailReminder: jest.fn().mockResolvedValue(undefined),
      sendMinorUpgradeReminder: jest.fn().mockResolvedValue(undefined),
    };
    service = new BirthdaySchedulerService(
      prisma as unknown as PrismaService,
      email as unknown as EmailService,
      {} as EmancipationService,
      new AppUrlService(),
    );
  });

  afterEach(() => {
    if (ORIGINAL_FRONTEND_URL === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = ORIGINAL_FRONTEND_URL;
  });

  it('links the turned-18 mail to login and the parent reminders to the dashboard', async () => {
    const birthDate = new Date();
    birthDate.setFullYear(birthDate.getFullYear() - 17);
    prisma.shareholder.findMany
      // Turning 18, with an email: auto-convert.
      .mockResolvedValueOnce([
        {
          id: 's18',
          email: 'adult@x.be',
          firstName: 'A',
          lastName: 'X',
          coopId: 'c1',
          coop,
          registeredBy: null,
          emancipationToken: null,
        },
      ])
      // Turning 16 without an email.
      .mockResolvedValueOnce([
        {
          id: 's16',
          firstName: 'B',
          lastName: 'Y',
          coopId: 'c1',
          coop,
          registeredBy: { email: 'parent16@x.be' },
        },
      ])
      // Yearly reminder.
      .mockResolvedValueOnce([
        {
          id: 's17',
          firstName: 'C',
          lastName: 'Z',
          birthDate,
          coopId: 'c1',
          coop,
          registeredBy: { email: 'parent17@x.be' },
        },
      ]);

    await service.checkMinorBirthdays();

    expect(email.sendMinorTurnedAdultNotification).toHaveBeenCalledWith(
      'c1',
      'adult@x.be',
      expect.objectContaining({ loginUrl: 'https://opencoop.test/login' }),
    );
    expect(email.sendSetMinorEmailReminder).toHaveBeenCalledTimes(2);
    expect(email.sendSetMinorEmailReminder).toHaveBeenNthCalledWith(
      1,
      'c1',
      'parent16@x.be',
      expect.objectContaining({ dashboardUrl: 'https://opencoop.test/dashboard' }),
    );
    expect(email.sendSetMinorEmailReminder).toHaveBeenNthCalledWith(
      2,
      'c1',
      'parent17@x.be',
      expect.objectContaining({ dashboardUrl: 'https://opencoop.test/dashboard' }),
    );
  });

  it('links the upgrade reminder to the emancipate page', async () => {
    delete process.env.FRONTEND_URL;
    prisma.shareholderEmancipationToken.findMany.mockResolvedValue([
      {
        id: 't1',
        token: 'tok-abc',
        expiresAt: new Date(Date.now() + 10 * 24 * 3600 * 1000),
        shareholder: {
          coopId: 'c1',
          firstName: 'B',
          lastName: 'Y',
          coop,
          registeredBy: { email: 'parent@x.be' },
        },
      },
    ]);

    await service.sendUpgradeTokenReminders();

    expect(email.sendMinorUpgradeReminder).toHaveBeenCalledWith(
      'c1',
      'parent@x.be',
      expect.objectContaining({ upgradeUrl: 'http://localhost:3002/emancipate/tok-abc' }),
    );
  });
});
