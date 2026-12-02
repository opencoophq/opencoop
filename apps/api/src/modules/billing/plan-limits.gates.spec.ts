// The services below pull in the PDF stack, which Jest cannot parse; none of it runs here.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';
import { PlanLimitException } from './plan-entitlements';
import { ShareClassesService } from '../shares/share-classes.service';
import { BankImportService } from '../bank-import/bank-import.service';
import { PontoService } from '../ponto/ponto.service';
import { CoopsService } from '../coops/coops.service';
import { ChannelsService } from '../channels/channels.service';

/**
 * Each gated service, built by hand with a real PlanLimitsService over a mocked
 * Prisma. A refused call must write nothing; an allowed call must get past the gate.
 */

const COOPS = {
  essentials: {
    plan: 'ESSENTIALS',
    slug: 'nieuwe-coop',
    billingMode: 'STRIPE',
    planLimitsEnforced: true,
  },
  professional: {
    plan: 'PROFESSIONAL',
    slug: 'nieuwe-coop',
    billingMode: 'STRIPE',
    planLimitsEnforced: true,
  },
  legacyFree: {
    plan: 'FREE',
    slug: 'bronsgroen',
    billingMode: 'STRIPE',
    planLimitsEnforced: false,
  },
};
type CoopKind = keyof typeof COOPS;
const ALLOWED: CoopKind[] = ['professional', 'legacyFree'];

const DEFAULT_CHANNEL = {
  id: 'ch1',
  coopId: 'c1',
  isDefault: true,
  primaryColor: '#1e40af',
  secondaryColor: '#3b82f6',
  logoUrl: null,
};

function makePrisma(kind: CoopKind, shareClassCount = 0) {
  const prisma = {
    coop: { findUnique: jest.fn().mockResolvedValue({ ...COOPS[kind], pontoEnabled: false }) },
    shareClass: {
      count: jest.fn().mockResolvedValue(shareClassCount),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest
        .fn()
        .mockImplementation(({ data }) => Promise.resolve({ id: `sc-${data.code}` })),
    },
    channel: {
      findFirst: jest.fn().mockResolvedValue(DEFAULT_CHANNEL),
      create: jest.fn().mockResolvedValue({ id: 'ch2' }),
      update: jest.fn().mockResolvedValue(DEFAULT_CHANNEL),
    },
    channelShareClass: { create: jest.fn() },
    bankImport: { create: jest.fn() },
    bankTransaction: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    pontoConnection: {
      findUnique: jest.fn().mockResolvedValue({ id: 'pc1', accessToken: 'x' }),
      delete: jest.fn(),
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  return prisma;
}

const audit = { log: jest.fn(), diff: jest.fn().mockReturnValue([]) };

async function expectPlanLimit(promise: Promise<unknown>, feature: string) {
  const error = await promise.then(
    () => {
      throw new Error('Expected PlanLimitException');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PlanLimitException);
  expect((error as PlanLimitException).getResponse()).toMatchObject({
    code: 'PLAN_LIMIT',
    feature,
  });
}

describe('plan limits per feature (EE-75)', () => {
  describe('share classes', () => {
    function build(kind: CoopKind, existing = 0) {
      const prisma = makePrisma(kind, existing);
      const service = new ShareClassesService(
        prisma as never,
        audit as never,
        new PlanLimitsService(prisma as never),
      );
      return { prisma, service };
    }
    const dto = { name: 'B', code: 'B', pricePerShare: 50 } as never;
    const csv = 'name;code;price\nKlasse A;A;50\nKlasse B;B;100\n';

    it('refuses a second class on enforced Essentials', async () => {
      const { prisma, service } = build('essentials', 1);
      await expectPlanLimit(service.create('c1', dto), 'shareClasses');
      expect(prisma.shareClass.create).not.toHaveBeenCalled();
    });

    it('lets enforced Essentials create its first class', async () => {
      const { prisma, service } = build('essentials', 0);
      await service.create('c1', dto);
      expect(prisma.shareClass.create).toHaveBeenCalledTimes(1);
    });

    it.each(ALLOWED)('lets %s create more classes', async (kind) => {
      const { prisma, service } = build(kind, 5);
      await service.create('c1', dto);
      expect(prisma.shareClass.create).toHaveBeenCalledTimes(1);
    });

    it('refuses a CSV with 2 new classes on enforced Essentials and writes nothing', async () => {
      const { prisma, service } = build('essentials', 0);
      await expectPlanLimit(service.importCsv('c1', csv), 'shareClasses');
      expect(prisma.shareClass.create).not.toHaveBeenCalled();
    });

    it('counts only rows that create a class: an existing code plus 1 new fits Essentials', async () => {
      const { prisma, service } = build('essentials', 0);
      prisma.shareClass.findMany.mockResolvedValue([{ code: 'A' }]);
      await expect(service.importCsv('c1', csv)).resolves.toEqual({ imported: 1, skipped: 1 });
      expect(prisma.shareClass.create).toHaveBeenCalledTimes(1);
      expect(prisma.shareClass.create.mock.calls[0][0].data.code).toBe('B');
    });

    it('does not check the limit when the CSV creates nothing', async () => {
      const { prisma, service } = build('essentials', 3);
      prisma.shareClass.findMany.mockResolvedValue([{ code: 'A' }, { code: 'B' }]);
      await expect(service.importCsv('c1', csv)).resolves.toEqual({ imported: 0, skipped: 2 });
    });

    it('counts a repeated code in the CSV once', async () => {
      const { prisma, service } = build('essentials', 0);
      const dup = 'name;code;price\nKlasse A;A;50\nKlasse A bis;A;60\n';
      await expect(service.importCsv('c1', dup)).resolves.toEqual({ imported: 1, skipped: 1 });
      expect(prisma.shareClass.create).toHaveBeenCalledTimes(1);
    });

    it.each(ALLOWED)('lets %s import many classes', async (kind) => {
      const { prisma, service } = build(kind, 5);
      await expect(service.importCsv('c1', csv)).resolves.toEqual({ imported: 2, skipped: 0 });
      expect(prisma.shareClass.create).toHaveBeenCalledTimes(2);
    });

    it('lets enforced Essentials edit a grandfathered class', async () => {
      const { prisma, service } = build('essentials', 3);
      prisma.shareClass.findFirst.mockResolvedValueOnce({ id: 'sc-old', coopId: 'c1' });
      (prisma.shareClass as Record<string, jest.Mock>).update = jest
        .fn()
        .mockResolvedValue({ id: 'sc-old' });
      await expect(service.update('sc-old', 'c1', { name: 'Nieuw' } as never)).resolves.toEqual({
        id: 'sc-old',
      });
    });
  });

  describe('bank import and matching', () => {
    function build(kind: CoopKind) {
      const prisma = makePrisma(kind);
      const service = new BankImportService(
        prisma as never,
        {} as never,
        {} as never,
        { matchTransaction: jest.fn() } as never,
        {} as never,
        { syncAfterOperation: jest.fn() } as never,
        new PlanLimitsService(prisma as never),
      );
      return { prisma, service };
    }

    it('refuses CSV import on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(
        service.importCsvText('c1', 'u1', 'x.csv', 'date;amount\n', 'generic'),
        'bankImport',
      );
      expect(prisma.bankImport.create).not.toHaveBeenCalled();
    });

    it('refuses CSV file import on enforced Essentials', async () => {
      const { service } = build('essentials');
      await expectPlanLimit(
        service.importCsv('c1', 'u1', 'x.csv', Buffer.from('date;amount\n'), 'generic'),
        'bankImport',
      );
    });

    it.each(ALLOWED)('lets %s import (past the gate to CSV parsing)', async (kind) => {
      const { service } = build(kind);
      await expect(
        service.importCsvText('c1', 'u1', 'x.csv', '', 'generic'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a manual match on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(
        service.manualMatch('c1', 'bt1', { registrationId: 'r1' }, 'u1'),
        'bankImport',
      );
      expect(prisma.bankTransaction.findFirst).not.toHaveBeenCalled();
    });

    it.each(ALLOWED)('lets %s match manually (past the gate to the lookup)', async (kind) => {
      const { service } = build(kind);
      await expect(
        service.manualMatch('c1', 'bt1', { registrationId: 'r1' }, 'u1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses rematch on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(service.rematch('c1', 'u1'), 'bankImport');
      expect(prisma.bankTransaction.findMany).not.toHaveBeenCalled();
    });

    it.each(ALLOWED)('lets %s rematch', async (kind) => {
      const { service } = build(kind);
      await expect(service.rematch('c1', 'u1')).resolves.toMatchObject({ checked: 0 });
    });

    it('leaves reading open on enforced Essentials', async () => {
      const { service } = build('essentials');
      await expect(service.getUnmatchedTransactions('c1')).resolves.toEqual([]);
    });
  });

  describe('Ponto', () => {
    function build(kind: CoopKind) {
      const prisma = makePrisma(kind);
      const pontoClient = { revokeToken: jest.fn(), assertOAuthConfigured: jest.fn() };
      const service = new PontoService(
        prisma as never,
        pontoClient as never,
        {} as never,
        {} as never,
        {} as never,
        new PlanLimitsService(prisma as never),
      );
      return { prisma, service, pontoClient };
    }

    it('refuses to start a connection on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(service.initiateConnection('c1'), 'bankImport');
      expect(prisma.pontoConnection.create).not.toHaveBeenCalled();
    });

    it('refuses reauthorize before deleting the old connection', async () => {
      const { prisma, service, pontoClient } = build('essentials');
      await expectPlanLimit(service.reauthorize('c1'), 'bankImport');
      expect(pontoClient.revokeToken).not.toHaveBeenCalled();
      expect(prisma.pontoConnection.delete).not.toHaveBeenCalled();
    });

    it.each(ALLOWED)('lets %s start (past the gate to the pontoEnabled check)', async (kind) => {
      const { service } = build(kind);
      await expect(service.initiateConnection('c1')).rejects.toThrow(
        'Ponto is not enabled for this cooperative',
      );
    });
  });

  describe('coop branding (default channel)', () => {
    function build(kind: CoopKind) {
      const prisma = makePrisma(kind);
      const service = new CoopsService(
        prisma as never,
        {} as never,
        {} as never,
        audit as never,
        {} as never,
        { add: jest.fn() } as never,
        new PlanLimitsService(prisma as never),
      );
      return { prisma, service };
    }

    it('refuses a color change on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(service.updateBranding('c1', { primaryColor: '#ff0000' }), 'branding');
      expect(prisma.channel.update).not.toHaveBeenCalled();
    });

    it('lets enforced Essentials re-save the stored colors (any case)', async () => {
      const { prisma, service } = build('essentials');
      await service.updateBranding('c1', { primaryColor: '#1E40AF', secondaryColor: '#3b82f6' });
      expect(prisma.channel.update).toHaveBeenCalledTimes(1);
    });

    it.each(ALLOWED)('lets %s change colors', async (kind) => {
      const { prisma, service } = build(kind);
      await service.updateBranding('c1', { primaryColor: '#ff0000' });
      expect(prisma.channel.update).toHaveBeenCalledTimes(1);
    });

    it('refuses a logo upload on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(service.uploadLogo('c1', {} as never), 'branding');
      expect(prisma.channel.update).not.toHaveBeenCalled();
    });

    it.each(ALLOWED)('lets %s upload a logo (past the gate to file validation)', async (kind) => {
      const { service } = build(kind);
      await expect(service.uploadLogo('c1', {} as never)).rejects.toThrow('No file provided');
    });

    it('lets enforced Essentials remove its logo', async () => {
      const { prisma, service } = build('essentials');
      await expect(service.removeLogo('c1')).resolves.toBeUndefined();
      expect(prisma.channel.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { logoUrl: null } }),
      );
    });
  });

  describe('channels', () => {
    function build(kind: CoopKind) {
      const prisma = makePrisma(kind);
      prisma.channel.findFirst.mockImplementation(({ where }) =>
        Promise.resolve(where.slug ? null : DEFAULT_CHANNEL),
      );
      prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
        fn({ channel: { update: prisma.channel.update } }),
      );
      const service = new ChannelsService(
        prisma as never,
        audit as never,
        {} as never,
        {} as never,
        new PlanLimitsService(prisma as never),
      );
      return { prisma, service };
    }

    it('refuses a new channel with own colors on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(
        service.create('c1', { name: 'Actie', slug: 'actie', primaryColor: '#ff0000' } as never),
        'branding',
      );
      expect(prisma.channel.create).not.toHaveBeenCalled();
    });

    it('lets enforced Essentials create a channel with the default colors', async () => {
      const { prisma, service } = build('essentials');
      await service.create('c1', {
        name: 'Actie',
        slug: 'actie',
        primaryColor: '#1e40af',
        secondaryColor: '#3b82f6',
      } as never);
      expect(prisma.channel.create).toHaveBeenCalledTimes(1);
    });

    it('refuses a channel color change on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(
        service.update('ch1', 'c1', { secondaryColor: '#00ff00' } as never),
        'branding',
      );
      expect(prisma.channel.update).not.toHaveBeenCalled();
    });

    it('lets enforced Essentials save the channel form with unchanged colors', async () => {
      const { prisma, service } = build('essentials');
      await service.update('ch1', 'c1', {
        name: 'Nieuwe naam',
        primaryColor: '#1e40af',
        secondaryColor: '#3b82f6',
      } as never);
      expect(prisma.channel.update).toHaveBeenCalledTimes(1);
    });

    it.each(ALLOWED)('lets %s change channel colors', async (kind) => {
      const { prisma, service } = build(kind);
      await service.update('ch1', 'c1', { primaryColor: '#ff0000' } as never);
      expect(prisma.channel.update).toHaveBeenCalledTimes(1);
    });

    it('refuses a channel logo upload on enforced Essentials', async () => {
      const { prisma, service } = build('essentials');
      await expectPlanLimit(service.uploadLogo('ch1', 'c1', {} as never), 'branding');
      expect(prisma.channel.update).not.toHaveBeenCalled();
    });

    it.each(ALLOWED)('lets %s upload a channel logo (past the gate)', async (kind) => {
      const { service } = build(kind);
      await expect(service.uploadLogo('ch1', 'c1', {} as never)).rejects.toThrow(
        'No file provided',
      );
    });
  });
});
