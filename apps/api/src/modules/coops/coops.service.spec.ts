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
import { COOP_SETTINGS_SELECT, CoopsService } from './coops.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import * as factory from '../audience-sync/audience-provider.factory';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { PRO_ENTITLEMENT_SELECT, ProEntitlementCoop } from '../custom-domains/pro-entitlement';
import { ENTITLEMENT, withPlan } from '../../test-utils/pro-entitlement';

// Columns a create or update response must never carry (#319 follow-up).
const PRIVATE_COOP_FIELDS = {
  brevoApiKey: 'encrypted:brevo',
  smtpPass: 'encrypted:smtp',
  graphClientSecret: 'encrypted:graph',
  apiKeyHash: '$2b$10$hash',
  customDomainCfId: 'cf-1',
  customDomainFailureReason: 'cname_pending',
  customDomainProofToken: 'domain-token',
  customDomainRevision: 3,
  customDomainPendingSince: new Date('2026-12-01T00:00:00.000Z'),
  senderDomainProofToken: 'sender-token',
};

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
        {
          provide: PlanLimitsService,
          useValue: { assertFeature: jest.fn(), assertCanAddShareClasses: jest.fn() },
        },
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
    firstName: 'Robin',
    lastName: 'Voorbeeld',
    email: 'FIXTURE.CONTACT@EXAMPLE.COM',
    shareClassId: 'sc-1',
    quantity: 1,
    privacyAccepted: true,
  };

  it('returns existing_shareholder (orphan) when email matches a migrated shareholder with no user account', async () => {
    prisma.shareholder.findFirst.mockResolvedValue({ userId: null });

    const result = await service.publicRegister('bronsgroen', dto as any);

    expect(result).toEqual({
      status: 'existing_shareholder',
      email: 'fixture.contact@example.com',
      hasUserAccount: false,
    });
    expect(prisma.shareholder.findFirst).toHaveBeenCalledWith({
      where: { coopId: 'coop-1', email: 'fixture.contact@example.com' },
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
      email: 'fixture.contact@example.com',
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

/** A findUnique mock that, like Prisma, returns only the selected columns. */
function rowHonouringSelect(row: Record<string, unknown>) {
  return async (args: { select?: Record<string, unknown> } = {}) => {
    if (!args.select) return { ...row };
    return Object.fromEntries(
      Object.keys(args.select)
        .filter((k) => k in row)
        .map((k) => [k, row[k]]),
    );
  };
}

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
        {
          provide: PlanLimitsService,
          useValue: { assertFeature: jest.fn(), assertCanAddShareClasses: jest.fn() },
        },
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

  it('update() ignores custom domain and alias fields: only their own services write them', async () => {
    prisma.coop.findUnique.mockResolvedValue({ id: 'c1' });
    prisma.coop.update.mockResolvedValue({ id: 'c1', name: 'Test' });

    await service.update('c1', {
      name: 'Test',
      customDomain: 'leden.evil.be',
      customDomainStatus: 'ACTIVE',
      customDomainCheckedAt: new Date(),
      customDomainProofToken: 'known-token',
      customDomainCfId: 'cf-x',
      customDomainFailureReason: null,
      customDomainRevision: 99,
      customDomainPendingSince: null,
      aliasEnabled: true,
    } as any);

    const data = prisma.coop.update.mock.calls[0][0].data;
    expect(data).toEqual({ name: 'Test' });
  });

  it('update() returns the settings allowlist, never credentials or internal domain state', async () => {
    prisma.coop.findUnique.mockImplementation(
      rowHonouringSelect({
        id: 'c1',
        name: 'Test Coop',
        customDomain: 'leden.bronsgroen.be',
        customDomainStatus: 'PENDING_DNS',
        ...PRIVATE_COOP_FIELDS,
      }),
    );
    prisma.coop.update.mockResolvedValue({ id: 'c1' });

    const r = await service.update('c1', { name: 'Test Coop' } as any);

    for (const key of Object.keys(PRIVATE_COOP_FIELDS)) expect(r).not.toHaveProperty(key);
    expect(r).toMatchObject({ id: 'c1', name: 'Test Coop' });
    for (const key of Object.keys(PRIVATE_COOP_FIELDS)) {
      expect(COOP_SETTINGS_SELECT).not.toHaveProperty(key);
    }
  });

  it('encrypts smtp and Graph secrets and does not return them', async () => {
    prisma.coop.findUnique.mockImplementation(
      rowHonouringSelect({
        id: 'c1',
        smtpPass: 'enc1:encrypted:smtp-secret',
        graphClientSecret: 'enc1:encrypted:graph-secret',
        name: 'Test Coop',
      }),
    );
    prisma.coop.update.mockResolvedValue({ id: 'c1' });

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
      country: 'BE',
      plan: 'FREE',
      legalForm: 'CV',
      coopAddress: { country: 'BE' },
      createdAt,
    };
    let created: Record<string, unknown> = coop;
    const createdRow = () => created;
    const tx = {
      coop: {
        create: jest.fn(async (_args?: { data: Record<string, any> }) => created),
      },
      channel: { create: jest.fn().mockResolvedValue({ id: 'ch-1' }) },
      coopSlug: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: { data: object }) => ({ id: 'slug-1', ...data })),
      },
    };
    const prisma = {
      coop: {
        // The slug check finds nothing; the settings read after create finds the new row.
        findUnique: jest.fn(
          async (args: { where: { id?: string }; select?: Record<string, unknown> }) =>
            args.where.id ? rowHonouringSelect(createdRow())(args) : null,
        ),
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
      {} as never,
    );
    const setCreatedRow = (row: Record<string, unknown>) => {
      created = row;
    };
    return { service, prisma, auditService, emailService, tx, setCreatedRow };
  }

  it('audits the superadmin as actor and sends the internal notice', async () => {
    const { service, auditService, emailService, tx } = build();

    const created = await service.create(
      { name: 'Nieuwe Coop', slug: 'nieuwe-coop' },
      { id: 'admin-1', email: 'wouter@armlab.example', ip: '203.0.113.10', userAgent: 'curl' },
    );

    expect(created.id).toBe('coop-9');
    // A new coop has no history: its register starts now, without a backfill.
    expect(tx.coop.create.mock.calls[0][0]!.data.registerInitialisedAt).toBeInstanceOf(Date);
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
        { field: 'country', oldValue: null, newValue: 'BE' },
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

  it('never returns credentials or internal custom/sender domain state', async () => {
    const { service, tx, setCreatedRow } = build();
    const base = (await tx.coop.create()) as Record<string, unknown>;
    setCreatedRow({ ...base, ...PRIVATE_COOP_FIELDS });

    const created = await service.create({ name: 'Nieuwe Coop', slug: 'nieuwe-coop' }, {});

    for (const key of Object.keys(PRIVATE_COOP_FIELDS)) expect(created).not.toHaveProperty(key);
    expect(created).toMatchObject({ id: 'coop-9', slug: 'nieuwe-coop' });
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

  it('records the slug in the slug history inside the create transaction', async () => {
    const { service, tx } = build();

    await service.create({ name: 'Nieuwe Coop', slug: 'nieuwe-coop' });

    expect(tx.coopSlug.create).toHaveBeenCalledWith({
      data: { coopId: 'coop-9', slug: 'nieuwe-coop' },
    });
  });

  it('refuses a slug another coop held before (slugs are never released)', async () => {
    const { service, tx, auditService } = build();
    tx.coopSlug.findUnique.mockResolvedValue({
      id: 'slug-old',
      coopId: 'other-coop',
      slug: 'nieuwe-coop',
      retiredAt: new Date('2026-01-01T00:00:00Z'),
    });

    await expect(
      service.create({ name: 'Nieuwe Coop', slug: 'nieuwe-coop' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.coopSlug.create).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });
});

describe('CoopsService — existing coops keep a slug that is now reserved', () => {
  it.each(['demo', 'acc-legacy', 'api-coop', 'www'])(
    'finds the coop with slug %s: lookups never apply the reserved list',
    async (slug) => {
      const coop = { id: 'coop-old', slug, shareClasses: [], projects: [] };
      const prisma = { coop: { findUnique: jest.fn().mockResolvedValue(coop) } };
      const service = new CoopsService(
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { add: jest.fn() } as never,
        { assertFeature: jest.fn() } as never,
      );

      await expect(service.findBySlug(slug)).resolves.toBe(coop);
      expect(prisma.coop.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { slug } }),
      );
    },
  );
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
      {} as never,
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

describe('CoopsService — hideBranding (CD-11, Professional only)', () => {
  type CoopRow = ProEntitlementCoop & { id: string; hideBranding: boolean };

  function build(coop: CoopRow) {
    const prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue(coop),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          ...coop,
          ...data,
        })),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    // Real AuditService: the audit entry must come from the existing diff + log path.
    const auditService = new AuditService(prisma as unknown as PrismaService);
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      auditService,
      {} as never,
      { add: jest.fn() } as never,
      { assertFeature: jest.fn() } as never,
    );
    return { service, prisma };
  }

  it('lets a Professional coop turn it on and writes a Coop UPDATE audit entry', async () => {
    const { service, prisma } = build({
      id: 'c1',
      ...withPlan('PROFESSIONAL'),
      hideBranding: false,
    });

    await service.update('c1', { hideBranding: true } as never, 'user-1', '1.2.3.4', 'ua');

    expect(prisma.coop.update.mock.calls[0][0].data.hideBranding).toBe(true);
    expect(prisma.auditLog.create).toHaveBeenCalledTimes(1);
    const entry = prisma.auditLog.create.mock.calls[0][0].data;
    expect(entry).toMatchObject({
      coopId: 'c1',
      entity: 'Coop',
      entityId: 'c1',
      action: 'UPDATE',
      actorId: 'user-1',
    });
    expect(entry.changes).toEqual([{ field: 'hideBranding', oldValue: false, newValue: true }]);
  });

  it.each([
    ['ESSENTIALS', withPlan('ESSENTIALS')],
    ['FREE', withPlan('FREE')],
    ['PROFESSIONAL with expired trial', ENTITLEMENT.proTrialExpired],
  ])('refuses a %s coop with 403 and saves nothing', async (_label, entitlement) => {
    const { service, prisma } = build({ id: 'c1', ...entitlement, hideBranding: false });

    const result = service.update('c1', { hideBranding: true, name: 'X' } as never);

    await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    await expect(result).rejects.toThrow('Hiding OpenCoop branding requires the Professional plan');
    expect(prisma.coop.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses a lapsed Professional coop with 403 and saves nothing', async () => {
    const { service, prisma } = build({ id: 'c1', ...ENTITLEMENT.proLapsed, hideBranding: false });

    const result = service.update('c1', { hideBranding: true } as never);

    await expect(result).rejects.toBeInstanceOf(ForbiddenException);
    await expect(result).rejects.toThrow('Hiding OpenCoop branding requires the Professional plan');
    expect(prisma.coop.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('always lets a non-Professional coop turn it off, with an audit entry', async () => {
    const { service, prisma } = build({ id: 'c1', ...withPlan('FREE'), hideBranding: true });

    await service.update('c1', { hideBranding: false } as never);

    expect(prisma.coop.update.mock.calls[0][0].data.hideBranding).toBe(false);
    expect(prisma.auditLog.create.mock.calls[0][0].data.changes).toEqual([
      { field: 'hideBranding', oldValue: true, newValue: false },
    ]);
  });

  it('does not refuse a downgraded coop re-sending its unchanged stored value', async () => {
    const { service, prisma } = build({ id: 'c1', ...withPlan('ESSENTIALS'), hideBranding: true });

    await service.update('c1', { hideBranding: true, name: 'X' } as never);

    expect(prisma.coop.update).toHaveBeenCalled();
    const changes = prisma.auditLog.create.mock.calls[0][0].data.changes as Array<{
      field: string;
    }>;
    expect(changes.map((c) => c.field)).toEqual(['name']);
  });

  it('getSettings returns plan, the stored flag and the effective flag', async () => {
    const { service, prisma } = build({ id: 'c1', ...withPlan('ESSENTIALS'), hideBranding: true });

    const r = await service.getSettings('c1');

    const select = prisma.coop.findUnique.mock.calls[0][0].select;
    expect(select).toMatchObject({ ...PRO_ENTITLEMENT_SELECT, hideBranding: true });
    expect(r).toMatchObject({
      plan: 'ESSENTIALS',
      hideBranding: true,
      hideBrandingEffective: false,
      hideBrandingAllowed: false,
    });
  });

  it('getSettings keeps the billing columns out of the result', async () => {
    const { service } = build({ id: 'c1', ...withPlan('PROFESSIONAL'), hideBranding: true });

    const r = await service.getSettings('c1');

    expect(r).toHaveProperty('plan', 'PROFESSIONAL');
    expect(r).not.toHaveProperty('billingMode');
    expect(r).not.toHaveProperty('trialEndsAt');
    expect(r).not.toHaveProperty('subscription');
  });

  it.each([
    ['lapsed PROFESSIONAL', ENTITLEMENT.proLapsed],
    ['PROFESSIONAL with expired trial', ENTITLEMENT.proTrialExpired],
  ])('getSettings reports branding shown and not allowed for a %s coop', async (_l, ent) => {
    const { service } = build({ id: 'c1', ...ent, hideBranding: true });

    const r = await service.getSettings('c1');

    expect(r.hideBrandingEffective).toBe(false);
    expect(r.hideBrandingAllowed).toBe(false);
  });

  it('getSettings reports the effective flag true for Professional', async () => {
    const { service } = build({ id: 'c1', ...withPlan('PROFESSIONAL'), hideBranding: true });

    const r = await service.getSettings('c1');

    expect(r.hideBrandingEffective).toBe(true);
    expect(r.hideBrandingAllowed).toBe(true);
  });
});

describe('CoopsService.getPublicInfo — hideBranding', () => {
  function build(row: Record<string, unknown>) {
    const prisma = { coop: { findUnique: jest.fn().mockResolvedValue(row) } };
    const service = new CoopsService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { add: jest.fn() } as never,
      { assertFeature: jest.fn() } as never,
    );
    return { service, prisma };
  }

  const row = (entitlement: ProEntitlementCoop, hideBranding: boolean) => ({
    id: 'c1',
    slug: 'demo',
    name: 'Demo',
    bankName: null,
    bankIban: null,
    bankBic: null,
    ...entitlement,
    hideBranding,
    channels: [],
    shareClasses: [],
    projects: [],
  });

  it('selects only the entitlement columns and hideBranding as new columns', async () => {
    const { service, prisma } = build(row(withPlan('PROFESSIONAL'), true));

    await service.getPublicInfo('demo');

    const select = prisma.coop.findUnique.mock.calls[0][0].select;
    expect(Object.keys(select).sort()).toEqual(
      [
        'id',
        'slug',
        'name',
        'bankName',
        'bankIban',
        'bankBic',
        ...Object.keys(PRO_ENTITLEMENT_SELECT),
        'hideBranding',
        'channels',
        'shareClasses',
        'projects',
      ].sort(),
    );
  });

  it('returns the effective value and never the plan', async () => {
    const { service } = build(row(withPlan('PROFESSIONAL'), true));

    const r = await service.getPublicInfo('demo');

    expect(r.hideBranding).toBe(true);
    expect(r).not.toHaveProperty('plan');
    expect(r).not.toHaveProperty('billingMode');
    expect(r).not.toHaveProperty('trialEndsAt');
    expect(r).not.toHaveProperty('subscription');
  });

  it.each([
    ['ESSENTIALS', true, withPlan('ESSENTIALS')],
    ['FREE', true, withPlan('FREE')],
    ['PROFESSIONAL', false, withPlan('PROFESSIONAL')],
    ['lapsed PROFESSIONAL', true, ENTITLEMENT.proLapsed],
    ['PROFESSIONAL with expired trial', true, ENTITLEMENT.proTrialExpired],
  ])('returns false for plan %s with stored %s', async (_label, stored, entitlement) => {
    const { service } = build(row(entitlement, stored));

    const r = await service.getPublicInfo('demo');

    expect(r.hideBranding).toBe(false);
  });
});
