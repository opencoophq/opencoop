jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsService {},
}));
jest.mock('../registrations/registrations.service', () => ({
  RegistrationsService: class RegistrationsService {},
}));

import { ShareholderActionsController } from './shareholder-actions.controller';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { DocumentsService } from '../documents/documents.service';
import { MessagesService } from '../messages/messages.service';
import { CurrentUserData } from '../../common/decorators/current-user.decorator';

describe('ShareholderActionsController.getReferralStats', () => {
  const ORIGINAL_FRONTEND_URL = process.env.FRONTEND_URL;
  const user = { id: 'u1' } as CurrentUserData;
  let prisma: {
    shareholder: { findUnique: jest.Mock; findMany: jest.Mock };
    coop: { findUnique: jest.Mock };
  };
  let controller: ShareholderActionsController;

  beforeEach(() => {
    prisma = {
      shareholder: {
        findUnique: jest.fn().mockResolvedValue({
          id: 's1',
          userId: 'u1',
          type: 'INDIVIDUAL',
          coopId: 'c1',
          referralCode: 'REF42',
          coop: { id: 'c1', minimumHoldingPeriod: 0 },
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      coop: { findUnique: jest.fn() },
    };
    controller = new ShareholderActionsController(
      prisma as unknown as PrismaService,
      {} as AuditService,
      {} as RegistrationsService,
      {} as DocumentsService,
      {} as MessagesService,
      new AppUrlService(),
    );
  });

  afterEach(() => {
    if (ORIGINAL_FRONTEND_URL === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = ORIGINAL_FRONTEND_URL;
  });

  it('uses the coop website for the referral link when the coop has one', async () => {
    process.env.FRONTEND_URL = 'https://opencoop.test';
    prisma.coop.findUnique.mockResolvedValue({ slug: 'zon', coopWebsite: 'https://zon.be' });

    const stats = await controller.getReferralStats('s1', user);

    expect(stats.referralLink).toBe('https://zon.be/r/REF42');
  });

  it('falls back to FRONTEND_URL when the coop has no website', async () => {
    process.env.FRONTEND_URL = 'https://opencoop.test';
    prisma.coop.findUnique.mockResolvedValue({ slug: 'zon', coopWebsite: null });

    const stats = await controller.getReferralStats('s1', user);

    expect(stats.referralLink).toBe('https://opencoop.test/r/REF42');
  });

  it('falls back to the local default when FRONTEND_URL is unset', async () => {
    delete process.env.FRONTEND_URL;
    prisma.coop.findUnique.mockResolvedValue({ slug: 'zon', coopWebsite: '' });

    const stats = await controller.getReferralStats('s1', user);

    expect(stats.referralLink).toBe('http://localhost:3002/r/REF42');
  });
});

describe('ShareholderActionsController.updateProfile', () => {
  it('returns the member allowlist of the updated row, never internal notes', async () => {
    const row = {
      id: 's1',
      userId: 'u1',
      type: 'INDIVIDUAL',
      coopId: 'c1',
      firstName: 'Jan',
      phone: '0470',
      nationalId: '85.01.01-123.45',
      notes: [{ id: 'n1', body: 'SECRET-NOTE' }],
    };
    const prisma = {
      shareholder: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ ...row, coop: { id: 'c1', minimumHoldingPeriod: 0 } }),
        update: jest.fn().mockResolvedValue({ ...row, phone: '0471' }),
      },
    };
    const audit = { diff: jest.fn().mockReturnValue([]), log: jest.fn() };
    const controller = new ShareholderActionsController(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
      {} as RegistrationsService,
      {} as DocumentsService,
      {} as MessagesService,
      new AppUrlService(),
    );

    const result = await controller.updateProfile(
      's1',
      { id: 'u1' } as CurrentUserData,
      {
        phone: '0471',
      } as any,
    );
    const json = JSON.stringify(result);

    expect(json).not.toContain('SECRET-NOTE');
    expect(json).not.toContain('"notes"');
    expect(result).toEqual({
      id: 's1',
      userId: 'u1',
      type: 'INDIVIDUAL',
      coopId: 'c1',
      firstName: 'Jan',
      phone: '0471',
      nationalId: '85.01.01-123.45',
    });
  });
});
