// documents.service transitively imports @react-pdf/renderer (ESM-only) — mock it
// before any import that could trigger the chain.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('../../common/crypto/field-encryption', () => ({
  encryptField: jest.fn((v: string) => `encrypted:${v}`),
}));

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

process.env.FIELD_ENCRYPTION_KEY = 'a'.repeat(64);

import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LAPSED_SIGNUP_GRACE_MS, PublicSignupClosedException } from '../billing/signup-grace';
import * as Sentry from '@sentry/nestjs';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { CoopsService } from './coops.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import * as factory from '../audience-sync/audience-provider.factory';

describe('CoopsService.publicRegister — orphan-shareholder preflight', () => {
  let service: CoopsService;
  let prisma: any;
  let shareholdersService: any;
  let registrationsService: any;

  const baseCoop = {
    id: 'coop-1',
    slug: 'bronsgroen',
    shareClasses: [{ id: 'sc-1', isActive: true }],
    projects: [],
  };

  beforeEach(async () => {
    prisma = {
      coop: { findUnique: jest.fn().mockResolvedValue(baseCoop) },
      subscription: { findUnique: jest.fn().mockResolvedValue(null) },
      shareholder: {
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    shareholdersService = { create: jest.fn() };
    registrationsService = {
      createBuy: jest.fn().mockResolvedValue({ id: 'reg-1', ogmCode: '+++000/0001/00097+++' }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CoopsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ShareholdersService, useValue: shareholdersService },
        { provide: RegistrationsService, useValue: registrationsService },
        { provide: AuditService, useValue: {} },
        { provide: EmailService, useValue: { sendReferralSuccessNotification: jest.fn() } },
        { provide: getQueueToken('audience-sync'), useValue: { add: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(CoopsService);
  });

  const dto = {
    type: 'INDIVIDUAL' as const,
    firstName: 'Els',
    lastName: 'Rinkes',
    email: 'Els.Rinkes@telenet.be',
    shareClassId: 'sc-1',
    quantity: 1,
    privacyAccepted: true,
  };

  it('returns existing_shareholder (orphan) when email matches a migrated shareholder with no user account', async () => {
    prisma.shareholder.findFirst.mockResolvedValue({ userId: null });

    const result = await service.publicRegister('bronsgroen', dto as any);

    expect(result).toEqual({
      status: 'existing_shareholder',
      email: 'els.rinkes@telenet.be',
      hasUserAccount: false,
    });
    expect(prisma.shareholder.findFirst).toHaveBeenCalledWith({
      where: { coopId: 'coop-1', email: 'els.rinkes@telenet.be' },
      select: { userId: true },
    });
    expect(shareholdersService.create).not.toHaveBeenCalled();
    expect(registrationsService.createBuy).not.toHaveBeenCalled();
  });

  it('returns existing_shareholder with hasUserAccount=true when email matches a linked shareholder', async () => {
    prisma.shareholder.findFirst.mockResolvedValue({ userId: 'user-9' });

    const result = await service.publicRegister('bronsgroen', dto as any);

    expect(result).toEqual({
      status: 'existing_shareholder',
      email: 'els.rinkes@telenet.be',
      hasUserAccount: true,
    });
    expect(shareholdersService.create).not.toHaveBeenCalled();
  });

  it('refuses an anonymous purchase against someone else shareholder id', async () => {
    prisma.shareholder.findFirst.mockResolvedValue({
      id: 'sh-jan',
      userId: 'user-jan',
      type: 'INDIVIDUAL',
      registeredByUserId: null,
    });

    await expect(
      service.publicRegister('bronsgroen', { ...dto, shareholderId: 'sh-jan' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(registrationsService.createBuy).not.toHaveBeenCalled();
  });

  it('allows the signed-in owner to buy more shares', async () => {
    prisma.shareholder.findFirst.mockResolvedValue({
      id: 'sh-jan',
      userId: 'user-jan',
      type: 'INDIVIDUAL',
      registeredByUserId: null,
    });

    const result = await service.publicRegister(
      'bronsgroen',
      { ...dto, shareholderId: 'sh-jan' } as any,
      'user-jan',
    );

    expect(registrationsService.createBuy).toHaveBeenCalledWith(
      expect.objectContaining({ shareholderId: 'sh-jan' }),
    );
    expect(result).toMatchObject({ status: 'registered', shareholderId: 'sh-jan' });
  });

  it('proceeds with normal registration when email is new', async () => {
    prisma.shareholder.findFirst.mockResolvedValue(null);
    shareholdersService.create.mockResolvedValue({ id: 'sh-new' });

    const result = await service.publicRegister('bronsgroen', dto as any);

    expect(shareholdersService.create).toHaveBeenCalledTimes(1);
    expect(registrationsService.createBuy).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'registered',
      registrationId: 'reg-1',
      shareholderId: 'sh-new',
    });
  });

  it('skips preflight entirely when dto.isGift=true (recipient-email collision must not block anonymous gift buyers)', async () => {
    shareholdersService.create.mockResolvedValue({ id: 'sh-new' });

    await service.publicRegister('bronsgroen', { ...dto, isGift: true } as any);

    expect(prisma.shareholder.findFirst).not.toHaveBeenCalled();
    expect(shareholdersService.create).toHaveBeenCalledTimes(1);
  });

  it('refuses public signup once the 14-day lapse grace has ended', async () => {
    prisma.coop.findUnique.mockResolvedValue({ ...baseCoop, plan: 'ESSENTIALS' });
    prisma.subscription.findUnique.mockResolvedValue({
      status: 'CANCELED',
      lapsedAt: new Date(Date.now() - LAPSED_SIGNUP_GRACE_MS),
    });

    await expect(service.publicRegister('bronsgroen', dto as any)).rejects.toBeInstanceOf(
      PublicSignupClosedException,
    );
    expect(shareholdersService.create).not.toHaveBeenCalled();
    expect(registrationsService.createBuy).not.toHaveBeenCalled();
  });

  it('still accepts public signup during the lapse grace window', async () => {
    prisma.coop.findUnique.mockResolvedValue({ ...baseCoop, plan: 'ESSENTIALS' });
    prisma.subscription.findUnique.mockResolvedValue({ status: 'PAST_DUE', lapsedAt: new Date() });
    prisma.shareholder.findFirst.mockResolvedValue(null);
    shareholdersService.create.mockResolvedValue({ id: 'sh-new' });

    await expect(service.publicRegister('bronsgroen', dto as any)).resolves.toMatchObject({
      status: 'registered',
    });
  });
});

describe('CoopsService — Brevo audience-sync config', () => {
  let service: CoopsService;
  let audienceQueue: { add: jest.Mock; getJob: jest.Mock };
  let prisma: {
    coop: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    auditLog: {
      create: jest.Mock;
    };
  };
  beforeEach(async () => {
    prisma = {
      coop: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    audienceQueue = { add: jest.fn(), getJob: jest.fn().mockResolvedValue(null) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        CoopsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ShareholdersService, useValue: {} },
        { provide: RegistrationsService, useValue: {} },
        {
          provide: AuditService,
          useValue: {
            diff: jest.fn().mockReturnValue([]),
            log: jest.fn(),
          },
        },
        { provide: EmailService, useValue: {} },
        { provide: getQueueToken('audience-sync'), useValue: audienceQueue },
      ],
    }).compile();
    service = moduleRef.get(CoopsService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('encrypts brevoApiKey before persisting and preserves it when blank', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1' });
    prisma.coop.update.mockResolvedValue({ id: 'c1', brevoApiKey: 'encrypted:xkeysib-secret' });

    await service.update('c1', { brevoApiKey: 'xkeysib-secret' } as any);

    expect(prisma.coop.update.mock.calls[0][0].data.brevoApiKey).toBeDefined();
    expect(prisma.coop.update.mock.calls[0][0].data.brevoApiKey).not.toBe('xkeysib-secret');
    expect(prisma.coop.update.mock.calls[0][0].data.brevoApiKey).toBe('encrypted:xkeysib-secret');

    prisma.coop.update.mockClear();
    prisma.coop.update.mockResolvedValue({ id: 'c1' });

    await service.update('c1', { brevoApiKey: '' } as any);

    expect(prisma.coop.update.mock.calls[0][0].data).not.toHaveProperty('brevoApiKey');
  });

  it('getSettings never returns brevoApiKey', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1', brevoMembersListId: '3' });

    const r = await service.getSettings('c1');

    expect(r).not.toHaveProperty('brevoApiKey');
    const select = prisma.coop.findUnique.mock.calls[0][0].select;
    expect(select.brevoApiKey).toBeFalsy();
    expect(select.brevoMembersListId).toBe(true);
    expect(select.brevoResignedListId).toBe(true);
    expect(select.brevoProspectsListId).toBe(true);
    expect(select.emailAudienceProvider).toBe(true);
    expect(select.brevoLastSyncAt).toBe(true);
    expect(select.brevoLastSyncStatus).toBe(true);
    expect(select.senderDomain).toBe(true);
    expect(select.senderFromAddress).toBe(true);
    expect(select.senderDomainStatus).toBe(true);
    expect(select.senderDomainRecords).toBe(true);
    expect(select.senderDomainProofToken).toBeUndefined();
    expect(select.senderDomainRevision).toBeUndefined();
    expect(select.brevoApiKey).toBeFalsy();
  });

  it('update() ignores sender-domain fields so a settings save cannot mark a domain verified', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1', senderDomainStatus: null });
    prisma.coop.update.mockResolvedValue({ id: 'c1', name: 'Test' });

    await service.update('c1', {
      name: 'Test',
      senderDomain: 'evil.test',
      senderDomainStatus: 'verified',
      senderFromAddress: 'noreply@evil.test',
      senderDomainProofToken: 'known-token',
      senderDomainProofAt: new Date(),
      senderDomainRevision: 99,
    } as any);

    const data = prisma.coop.update.mock.calls[0][0].data;
    expect(data.name).toBe('Test');
    expect(data.senderDomain).toBeUndefined();
    expect(data.senderDomainStatus).toBeUndefined();
    expect(data.senderFromAddress).toBeUndefined();
    expect(data.senderDomainProofToken).toBeUndefined();
    expect(data.senderDomainProofAt).toBeUndefined();
    expect(data.senderDomainRevision).toBeUndefined();
  });

  it('update() never returns brevoApiKey even if Prisma returns it', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1' });
    prisma.coop.update.mockResolvedValue({
      id: 'c1',
      brevoApiKey: 'encrypted:some-ciphertext',
      name: 'Test Coop',
    });

    const r = await service.update('c1', { name: 'Test Coop' } as any);

    expect(r).not.toHaveProperty('brevoApiKey');
    expect(r).toMatchObject({ name: 'Test Coop' });
  });

  it('update() never returns the external API key hash', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1' });
    prisma.coop.update.mockResolvedValue({
      id: 'c1',
      apiKeyHash: '$2b$10$hash',
      apiKeyPrefix: 'oc_abcd',
      name: 'Test Coop',
    });

    const r = await service.update('c1', { name: 'Test Coop' } as any);

    expect(r).not.toHaveProperty('apiKeyHash');
    expect(r).toMatchObject({ name: 'Test Coop' });
  });

  it('encrypts smtp and Graph secrets and does not return them', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1', smtpPass: null, graphClientSecret: null });
    prisma.coop.update.mockResolvedValue({
      id: 'c1',
      smtpPass: 'enc1:encrypted:smtp-secret',
      graphClientSecret: 'enc1:encrypted:graph-secret',
      name: 'Test Coop',
    });

    const r = await service.update('c1', {
      smtpPass: 'smtp-secret',
      graphClientSecret: 'graph-secret',
    } as any);

    const data = prisma.coop.update.mock.calls[0][0].data;
    expect(data.smtpPass).toBe('enc1:encrypted:smtp-secret');
    expect(data.graphClientSecret).toBe('enc1:encrypted:graph-secret');
    expect(r).not.toHaveProperty('smtpPass');
    expect(r).not.toHaveProperty('graphClientSecret');
    expect(r).toMatchObject({ name: 'Test Coop' });
  });

  it('masks brevoApiKey changes in audit log', async () => {
    // Real AuditService — no existing audit.service.spec.ts; exercise masking directly.
    const realAudit = new AuditService(prisma as unknown as PrismaService);
    await realAudit.log({
      coopId: 'c1',
      entity: 'Coop',
      entityId: 'c1',
      action: 'UPDATE',
      changes: [
        { field: 'brevoApiKey', oldValue: 'old-key', newValue: 'new-key' },
        { field: 'name', oldValue: 'A', newValue: 'B' },
      ],
    });

    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
    const stored = prisma.auditLog.create.mock.calls[0][0].data.changes as Array<{
      field: string;
      oldValue: unknown;
      newValue: unknown;
    }>;
    const brevoChange = stored.find((c) => c.field === 'brevoApiKey');
    expect(brevoChange).toEqual({ field: 'brevoApiKey', oldValue: '***', newValue: '***' });
    const nameChange = stored.find((c) => c.field === 'name');
    expect(nameChange).toEqual({ field: 'name', oldValue: 'A', newValue: 'B' });
  });

  it('triggerAudienceSync enqueues a manual reconcile-all', async () => {
    await expect(service.triggerAudienceSync('c1')).resolves.toEqual({
      queued: true,
      skipped: false,
    });
    expect(audienceQueue.add).toHaveBeenCalledWith(
      'reconcile-all',
      { coopId: 'c1', trigger: 'manual' },
      { jobId: 'reconcile-all:c1', removeOnComplete: true, removeOnFail: true },
    );
  });

  it('triggerAudienceSync skips when that coop already has an active reconcile-all', async () => {
    audienceQueue.getJob.mockResolvedValue({ getState: jest.fn().mockResolvedValue('waiting') });
    await expect(service.triggerAudienceSync('c1')).resolves.toEqual({
      queued: false,
      skipped: true,
    });
    expect(audienceQueue.add).not.toHaveBeenCalled();
  });

  it('testAudienceConnection returns the provider verify result', async () => {
    prisma.coop.findUnique.mockResolvedValue({
      id: 'c1',
      emailAudienceProvider: 'brevo',
      brevoApiKey: 'enc',
    });
    jest.spyOn(factory, 'getAudienceProvider').mockReturnValue({
      verifyConnection: jest.fn().mockResolvedValue({ ok: true }),
      listLists: jest.fn(),
      upsertContact: jest.fn(),
    } as any);
    expect(await service.testAudienceConnection('c1')).toEqual({ ok: true });
  });

  it('listAudienceLists returns provider lists for an existing coop', async () => {
    const coop = { id: 'c1', emailAudienceProvider: 'brevo', brevoApiKey: 'enc' };
    prisma.coop.findUnique.mockResolvedValue(coop);
    const listLists = jest.fn().mockResolvedValue([{ id: '3', name: 'Coöperanten' }]);
    jest.spyOn(factory, 'getAudienceProvider').mockReturnValue({
      verifyConnection: jest.fn(),
      listLists,
      upsertContact: jest.fn(),
    } as any);

    expect(await service.listAudienceLists('c1')).toEqual([{ id: '3', name: 'Coöperanten' }]);
    expect(factory.getAudienceProvider).toHaveBeenCalledTimes(1);
    expect(factory.getAudienceProvider).toHaveBeenCalledWith(coop);
    expect(listLists).toHaveBeenCalledTimes(1);
    expect(listLists).toHaveBeenCalledWith();
  });

  it('listAudienceLists throws NotFoundException when coop is missing', async () => {
    prisma.coop.findUnique.mockResolvedValue(null);
    jest.spyOn(factory, 'getAudienceProvider');

    await expect(service.listAudienceLists('c1')).rejects.toThrow(NotFoundException);
    expect(factory.getAudienceProvider).not.toHaveBeenCalled();
  });
});

describe('CoopsService.create', () => {
  const createdAt = new Date('2026-08-13T12:00:00.000Z');

  function build() {
    const coop = {
      id: 'coop-9',
      name: 'Nieuwe Coop',
      slug: 'nieuwe-coop',
      plan: 'FREE',
      legalForm: 'CV',
      coopAddress: { country: 'BE' },
      createdAt,
    };
    const tx = {
      coop: { create: jest.fn().mockResolvedValue(coop) },
      channel: { create: jest.fn().mockResolvedValue({ id: 'ch-1' }) },
    };
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([{ ogmPrefix: '007' }]),
      },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };
    const emailService = { notifyCoopCreated: jest.fn() };
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      auditService as never,
      emailService as never,
      { add: jest.fn() } as never,
    );
    return { service, prisma, auditService, emailService, tx };
  }

  it('audits the superadmin as actor and sends the internal notice', async () => {
    const { service, auditService, emailService, tx } = build();

    const created = await service.create(
      { name: 'Nieuwe Coop', slug: 'nieuwe-coop' },
      { id: 'admin-1', email: 'wouter@armlab.example', ip: '203.0.113.10', userAgent: 'curl' },
    );

    expect(created.id).toBe('coop-9');
    // A new coop has no history: its register starts now, without a backfill.
    expect(tx.coop.create.mock.calls[0][0].data.registerInitialisedAt).toBeInstanceOf(Date);
    expect(tx.channel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ coopId: 'coop-9', isDefault: true }),
      }),
    );
    expect(auditService.log).toHaveBeenCalledWith({
      coopId: 'coop-9',
      entity: 'Coop',
      entityId: 'coop-9',
      action: 'CREATE',
      changes: [
        { field: 'name', oldValue: null, newValue: 'Nieuwe Coop' },
        { field: 'slug', oldValue: null, newValue: 'nieuwe-coop' },
        { field: 'plan', oldValue: null, newValue: 'FREE' },
        { field: 'source', oldValue: null, newValue: 'superadmin' },
      ],
      actorId: 'admin-1',
      ipAddress: '203.0.113.10',
      userAgent: 'curl',
    });
    expect(emailService.notifyCoopCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        coopId: 'coop-9',
        source: 'superadmin',
        legalForm: 'CV',
        country: 'BE',
        adminEmail: null,
        createdByEmail: 'wouter@armlab.example',
        createdAt,
      }),
    );
  });

  it('still returns the coop when the notice throws', async () => {
    const { service, emailService } = build();
    emailService.notifyCoopCreated.mockImplementation(() => {
      throw new Error('notify exploded');
    });

    await expect(
      service.create({ name: 'Nieuwe Coop', slug: 'nieuwe-coop' }, { id: 'admin-1' }),
    ).resolves.toMatchObject({ id: 'coop-9' });
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error));
  });

  it('does not audit or notify when the slug is taken', async () => {
    const { service, prisma, auditService, emailService } = build();
    prisma.coop.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create({ name: 'Nieuwe Coop', slug: 'nieuwe-coop' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(auditService.log).not.toHaveBeenCalled();
    expect(emailService.notifyCoopCreated).not.toHaveBeenCalled();
  });
});

describe('CoopsService.update — formalRegisterEnabled needs an initialised register', () => {
  const MARKER = new Date('2026-11-29T12:00:00.000Z');

  function build(coop: { formalRegisterEnabled: boolean; registerInitialisedAt: Date | null }) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', ...coop }),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'c1',
          ...data,
        })),
      },
      // Entries exist either way: only the marker decides whether the register is initialised.
      registerEntry: { findFirst: jest.fn().mockResolvedValue({ id: 'e1' }) },
    };
    const auditService = { diff: jest.fn().mockReturnValue([]), log: jest.fn() };
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      auditService as never,
      {} as never,
      { add: jest.fn() } as never,
    );
    return { service, prisma };
  }

  it('refuses to turn the flag on without the initialisation marker and saves nothing', async () => {
    const { service, prisma } = build({
      formalRegisterEnabled: false,
      registerInitialisedAt: null,
    });

    const result = service.update('c1', {
      formalRegisterEnabled: true,
      name: 'Nieuwe naam',
    } as never);

    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(result).rejects.toThrow(
      'Register not initialised for this coop; run the backfill first',
    );
    expect(prisma.registerEntry.findFirst).not.toHaveBeenCalled();
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('turns the flag on once the register is initialised, even with zero entries', async () => {
    const { service, prisma } = build({
      formalRegisterEnabled: false,
      registerInitialisedAt: MARKER,
    });
    prisma.registerEntry.findFirst.mockResolvedValue(null);

    await service.update('c1', { formalRegisterEnabled: true } as never);

    expect(prisma.coop.update.mock.calls[0][0].data.formalRegisterEnabled).toBe(true);
  });

  it('keeps an already enabled flag on without checking the register', async () => {
    const { service, prisma } = build({ formalRegisterEnabled: true, registerInitialisedAt: null });

    await service.update('c1', { formalRegisterEnabled: true, name: 'X' } as never);

    expect(prisma.coop.update).toHaveBeenCalled();
  });

  it('always allows turning the flag off', async () => {
    const { service, prisma } = build({ formalRegisterEnabled: true, registerInitialisedAt: null });

    await service.update('c1', { formalRegisterEnabled: false } as never);

    expect(prisma.coop.update.mock.calls[0][0].data.formalRegisterEnabled).toBe(false);
  });
});

describe('CoopsService.update — statutory voting rules need the register', () => {
  type CoopState = {
    formalRegisterEnabled: boolean;
    registerInitialisedAt: Date | null;
    votingCapEnabled: boolean;
    suspendVotesOnUnpaidCall: boolean;
  };
  // The register is initialised (Coop.registerInitialisedAt), but not switched on.
  const OFF: CoopState = {
    formalRegisterEnabled: false,
    registerInitialisedAt: new Date('2026-11-29T10:00:00Z'),
    votingCapEnabled: false,
    suspendVotesOnUnpaidCall: false,
  };
  // The other rule columns are NOT NULL with these defaults.
  const DEFAULTS = {
    votingCapPercent: { toString: () => '10' },
    votingCapBasis: 'PRESENT_OR_REPRESENTED',
    votingCapIncludesProxies: true,
  };

  function build(coop: Partial<CoopState>) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', ...DEFAULTS, ...OFF, ...coop }),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'c1',
          ...data,
        })),
      },
      // No open resolution with votes: the mid-vote guard lets these saves through.
      resolution: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const auditService = { diff: jest.fn().mockReturnValue([]), log: jest.fn() };
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      auditService as never,
      {} as never,
      { add: jest.fn() } as never,
    );
    return { service, prisma };
  }

  it.each(['votingCapEnabled', 'suspendVotesOnUnpaidCall'])(
    'refuses to turn %s on while the register is off and saves nothing',
    async (field) => {
      const { service, prisma } = build({});

      const result = service.update('c1', { [field]: true, name: 'X' } as never);

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  it.each(['votingCapEnabled', 'suspendVotesOnUnpaidCall'])(
    'refuses to turn the register off while %s is on',
    async (field) => {
      const { service, prisma } = build({ formalRegisterEnabled: true, [field]: true });

      const result = service.update('c1', { formalRegisterEnabled: false } as never);

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  it('turns the cap on while the register is on', async () => {
    const { service, prisma } = build({ formalRegisterEnabled: true });

    await service.update('c1', {
      votingCapEnabled: true,
      votingCapPercent: 10,
      votingCapBasis: 'ALL_VOTES',
    } as never);

    expect(prisma.coop.update.mock.calls[0][0].data).toMatchObject({
      votingCapEnabled: true,
      votingCapPercent: 10,
      votingCapBasis: 'ALL_VOTES',
    });
  });

  it('turns the register and the rules on together', async () => {
    const { service, prisma } = build({});

    await service.update('c1', {
      formalRegisterEnabled: true,
      suspendVotesOnUnpaidCall: true,
    } as never);

    expect(prisma.coop.update).toHaveBeenCalled();
  });

  it.each(['votingCapEnabled', 'suspendVotesOnUnpaidCall'])(
    'refuses to turn the register and %s on together before the backfill',
    async (field) => {
      const { service, prisma } = build({ registerInitialisedAt: null });

      const result = service.update('c1', { formalRegisterEnabled: true, [field]: true } as never);

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  // A coop can have the switch on without the marker (set outside the app). The rules
  // would then weigh every vote 0, so turning one on is refused until the backfill ran.
  it.each(['votingCapEnabled', 'suspendVotesOnUnpaidCall'])(
    'refuses to turn %s on while the register is on but not initialised',
    async (field) => {
      const { service, prisma } = build({
        formalRegisterEnabled: true,
        registerInitialisedAt: null,
      });

      const result = service.update('c1', { [field]: true } as never);

      await expect(result).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
    },
  );

  it('turns the rules and the register off together', async () => {
    const { service, prisma } = build({ formalRegisterEnabled: true, votingCapEnabled: true });

    await service.update('c1', { formalRegisterEnabled: false, votingCapEnabled: false } as never);

    expect(prisma.coop.update).toHaveBeenCalled();
  });

  it('lets the cap settings change while the rules stay off', async () => {
    const { service, prisma } = build({});

    await service.update('c1', { votingCapPercent: 25, votingCapIncludesProxies: false } as never);

    expect(prisma.coop.update).toHaveBeenCalled();
  });
});

describe('CoopsService.update — no voting rule change while a vote is open', () => {
  const CURRENT = {
    formalRegisterEnabled: true,
    registerInitialisedAt: new Date('2026-11-29T10:00:00Z'),
    votingCapEnabled: true,
    // Prisma returns Decimal; the service compares its numeric value.
    votingCapPercent: { toString: () => '10' },
    votingCapBasis: 'PRESENT_OR_REPRESENTED',
    votingCapIncludesProxies: true,
    suspendVotesOnUnpaidCall: false,
  };
  const MESSAGE = 'Close the open resolutions with votes before changing the voting rules';

  function build(openResolution: { id: string } | null) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({ id: 'c1', ...CURRENT }),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: 'c1',
          ...data,
        })),
      },
      resolution: { findFirst: jest.fn().mockResolvedValue(openResolution) },
    };
    const auditService = { diff: jest.fn().mockReturnValue([]), log: jest.fn() };
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      auditService as never,
      {} as never,
      { add: jest.fn() } as never,
    );
    return { service, prisma };
  }

  it.each([
    ['votingCapEnabled', false],
    ['votingCapPercent', 12.5],
    ['votingCapBasis', 'ALL_VOTES'],
    ['votingCapIncludesProxies', false],
    ['suspendVotesOnUnpaidCall', true],
  ])('refuses to change %s while a resolution with votes is open', async (field, value) => {
    const { service, prisma } = build({ id: 'r1' });

    const result = service.update('c1', { [field]: value } as never);

    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(result).rejects.toThrow(MESSAGE);
    expect(prisma.resolution.findFirst).toHaveBeenCalledWith({
      where: {
        closedAt: null,
        votes: { some: {} },
        agendaItem: { meeting: { coopId: 'c1' } },
      },
      select: { id: true },
    });
    expect(prisma.coop.update).not.toHaveBeenCalled();
  });

  it('lets a save with unchanged rule values through', async () => {
    const { service, prisma } = build({ id: 'r1' });

    await service.update('c1', {
      name: 'X',
      votingCapEnabled: true,
      votingCapPercent: 10,
      votingCapBasis: 'PRESENT_OR_REPRESENTED',
      votingCapIncludesProxies: true,
      suspendVotesOnUnpaidCall: false,
    } as never);

    expect(prisma.resolution.findFirst).not.toHaveBeenCalled();
    expect(prisma.coop.update).toHaveBeenCalled();
  });

  it('lets other settings change while a vote is open', async () => {
    const { service, prisma } = build({ id: 'r1' });

    await service.update('c1', { name: 'X' } as never);

    expect(prisma.resolution.findFirst).not.toHaveBeenCalled();
    expect(prisma.coop.update).toHaveBeenCalled();
  });

  it('changes the rules when no open resolution has votes', async () => {
    const { service, prisma } = build(null);

    await service.update('c1', { votingCapPercent: 25 } as never);

    expect(prisma.coop.update.mock.calls[0][0].data.votingCapPercent).toBe(25);
  });
});
