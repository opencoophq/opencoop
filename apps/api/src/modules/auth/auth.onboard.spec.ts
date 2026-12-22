jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import * as Sentry from '@sentry/nestjs';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DPA_VERSION, TERMS_VERSION } from '@opencoop/shared';
import { OnboardingDto } from './dto/onboarding.dto';
import { AuthService } from './auth.service';
import { AppUrlService } from '../../common/urls/app-url.service';

describe('AuthService.onboard', () => {
  const createdAt = new Date('2026-08-13T12:00:00.000Z');
  const dto = {
    email: 'Ada@Zukunftdorf.example',
    password: 'Secret123',
    coopName: 'Zukunftdorf Billberge',
    coopSlug: 'zukunftdorf-billberge',
    plan: 'essentials' as const,
    name: 'Ada Admin',
    preferredLanguage: 'de',
    termsAccepted: true,
    dpaAccepted: true,
  };

  function build() {
    const user = {
      id: 'user-1',
      email: 'ada@zukunftdorf.example',
      name: 'Ada Admin',
      role: 'COOP_ADMIN',
      preferredLanguage: 'de',
    };
    const coop = {
      id: 'coop-1',
      name: dto.coopName,
      slug: dto.coopSlug,
      country: 'BE',
      plan: 'ESSENTIALS',
      legalForm: null,
      coopAddress: null,
      createdAt,
    };
    const tx = {
      user: { create: jest.fn().mockResolvedValue(user) },
      coop: { create: jest.fn().mockResolvedValue(coop) },
      coopRole: {
        create: jest.fn(async ({ data }: { data: { name: string } }) => ({
          id: `role-${data.name}`,
          name: data.name,
        })),
      },
      coopAdmin: { create: jest.fn().mockResolvedValue({ id: 'ca-1' }) },
      coopAdminRole: { create: jest.fn().mockResolvedValue({}) },
      channel: { create: jest.fn().mockResolvedValue({}) },
      coopSlug: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }: { data: object }) => ({ id: 'slug-1', ...data })),
      },
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      coop: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    const auditService = { log: jest.fn().mockResolvedValue(undefined) };
    const emailService = { notifyCoopCreated: jest.fn() };
    const authEmail = { sendVerificationEmail: jest.fn().mockResolvedValue(undefined) };
    const tokenService = {
      issueJwtForUser: jest
        .fn()
        .mockResolvedValue({ accessToken: 'access', refreshToken: 'refresh' }),
    };
    const coopsService = { generateUniqueOgmPrefix: jest.fn().mockResolvedValue('004') };

    const service = new AuthService(
      prisma as never,
      {} as never,
      {} as never,
      emailService as never,
      authEmail as never,
      coopsService as never,
      auditService as never,
      tokenService as never,
      new AppUrlService(),
    );

    return { service, prisma, auditService, emailService, authEmail, tx, tokenService };
  }

  it('writes an audit row for the new admin and notifies Armlab without waiting on SMTP', async () => {
    const { service, auditService, emailService, authEmail } = build();

    const result = await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    expect(result.coop).toEqual({ id: 'coop-1', name: dto.coopName, slug: dto.coopSlug });
    expect(auditService.log).toHaveBeenCalledWith({
      coopId: 'coop-1',
      entity: 'Coop',
      entityId: 'coop-1',
      action: 'CREATE',
      changes: [
        { field: 'name', oldValue: null, newValue: dto.coopName },
        { field: 'slug', oldValue: null, newValue: dto.coopSlug },
        { field: 'country', oldValue: null, newValue: 'BE' },
        { field: 'plan', oldValue: null, newValue: 'ESSENTIALS' },
        { field: 'adminEmail', oldValue: null, newValue: 'ada@zukunftdorf.example' },
        { field: 'source', oldValue: null, newValue: 'self-signup' },
        { field: 'termsVersion', oldValue: null, newValue: TERMS_VERSION },
        { field: 'dpaVersion', oldValue: null, newValue: DPA_VERSION },
        { field: 'acceptedAt', oldValue: null, newValue: expect.any(String) },
      ],
      actorId: 'user-1',
      ipAddress: '203.0.113.10',
      userAgent: 'Mozilla/5.0',
    });
    expect(emailService.notifyCoopCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        coopId: 'coop-1',
        name: dto.coopName,
        slug: dto.coopSlug,
        plan: 'ESSENTIALS',
        legalForm: null,
        country: null,
        adminEmail: 'ada@zukunftdorf.example',
        language: 'de',
        createdAt,
        source: 'self-signup',
      }),
    );
    expect(authEmail.sendVerificationEmail).toHaveBeenCalledWith(
      'ada@zukunftdorf.example',
      expect.any(String),
      'de',
    );
  });

  it('creates the coop with the register initialised: a new coop needs no backfill', async () => {
    const { service, tx } = build();

    await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    expect(tx.coop.create.mock.calls[0][0].data.registerInitialisedAt).toBeInstanceOf(Date);
  });

  it('creates the coop in BE when the signup names no country', async () => {
    const { service, tx } = build();

    await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    expect(tx.coop.create.mock.calls[0][0].data.country).toBe('BE');
  });

  it('creates the coop in the country the validated signup names', async () => {
    const { service, tx } = build();
    const body = plainToInstance(OnboardingDto, { ...dto, country: ' de ' });
    expect(await validate(body)).toEqual([]);

    await service.onboard(body, '203.0.113.10', 'Mozilla/5.0');

    expect(tx.coop.create.mock.calls[0][0].data.country).toBe('DE');
  });

  it('records the slug in the slug history inside the signup transaction', async () => {
    const { service, tx } = build();

    await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    expect(tx.coopSlug.create).toHaveBeenCalledWith({
      data: { coopId: 'coop-1', slug: dto.coopSlug },
    });
  });

  it('refuses a slug another coop held before with the normal slug 409', async () => {
    const { service, tx } = build();
    tx.coopSlug.findUnique.mockResolvedValue({
      id: 'slug-old',
      coopId: 'other-coop',
      slug: dto.coopSlug,
      retiredAt: new Date('2026-01-01T00:00:00Z'),
    });

    await expect(service.onboard(dto, '203.0.113.10', 'Mozilla/5.0')).rejects.toThrow(
      new ConflictException('Slug already in use'),
    );
  });

  it('signs the onboarding token with the full Admin permission set', async () => {
    const { service, tokenService } = build();

    await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    const user = tokenService.issueJwtForUser.mock.calls[0][0];
    expect(user.coopAdminOf[0].roles[0].role.permissions).toEqual(
      expect.objectContaining({ canManageMessages: true, canManageMeetings: true }),
    );
  });

  it('still logs the admin in when the internal notice throws', async () => {
    const { service, emailService, auditService } = build();
    emailService.notifyCoopCreated.mockImplementation(() => {
      throw new Error('notify exploded');
    });

    const result = await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

    expect(result.accessToken).toBe('access');
    expect(auditService.log).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error));
  });

  it('does not audit or notify when the email is already registered', async () => {
    const { service, prisma, auditService, emailService } = build();
    prisma.user.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(service.onboard(dto, '203.0.113.10')).rejects.toBeInstanceOf(ConflictException);
    expect(auditService.log).not.toHaveBeenCalled();
    expect(emailService.notifyCoopCreated).not.toHaveBeenCalled();
  });

  describe('terms and DPA acceptance', () => {
    it.each([
      ['termsAccepted false', { termsAccepted: false }],
      ['termsAccepted missing', { termsAccepted: undefined }],
      ['dpaAccepted false', { dpaAccepted: false }],
      ['dpaAccepted missing', { dpaAccepted: undefined }],
    ])('rejects with %s and creates nothing', async (_label, override) => {
      const { service, prisma, tx, auditService, emailService } = build();

      await expect(
        service.onboard({ ...dto, ...override } as never, '203.0.113.10'),
      ).rejects.toThrow(
        new BadRequestException(
          'You must accept the terms and conditions and the data processing agreement',
        ),
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.user.create).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
      expect(emailService.notifyCoopCreated).not.toHaveBeenCalled();
    });

    it('persists both acceptances with one timestamp and the current versions', async () => {
      const { service, tx, auditService } = build();

      await service.onboard(dto, '203.0.113.10', 'Mozilla/5.0');

      const data = tx.user.create.mock.calls[0][0].data;
      expect(data.termsAcceptedAt).toBeInstanceOf(Date);
      expect(data.dpaAcceptedAt).toBe(data.termsAcceptedAt);
      expect(data.termsVersion).toBe(TERMS_VERSION);
      expect(data.dpaVersion).toBe(DPA_VERSION);
      const audit = auditService.log.mock.calls[0][0];
      expect(audit.actorId).toBe('user-1');
      expect(audit.changes).toEqual(
        expect.arrayContaining([
          { field: 'termsVersion', oldValue: null, newValue: TERMS_VERSION },
          { field: 'dpaVersion', oldValue: null, newValue: DPA_VERSION },
          { field: 'acceptedAt', oldValue: null, newValue: data.dpaAcceptedAt.toISOString() },
        ]),
      );
    });
  });

  describe('OnboardingDto validation', () => {
    const errorsFor = async (override: Record<string, unknown>) =>
      (await validate(plainToInstance(OnboardingDto, { ...dto, ...override }))).map(
        (e) => e.property,
      );

    it('accepts a complete payload', async () => {
      expect(await errorsFor({})).toEqual([]);
    });

    it('fails when dpaAccepted is missing', async () => {
      expect(await errorsFor({ dpaAccepted: undefined })).toContain('dpaAccepted');
    });

    it.each(['true', 1, null])('fails when dpaAccepted is %p, not a boolean', async (value) => {
      expect(await errorsFor({ dpaAccepted: value })).toContain('dpaAccepted');
    });

    it.each(['BE', 'be', 'NL', ' fr '])('accepts country %p', async (country) => {
      expect(await errorsFor({ country })).toEqual([]);
    });

    it.each(['Belgium', 'XX', 'B', 'BEL', '', 32, null])('refuses country %p', async (country) => {
      expect(await errorsFor({ country })).toContain('country');
    });

    it.each(['free', 'FREE', 'Free'])('rejects plan %p', async (plan) => {
      expect(await errorsFor({ plan })).toContain('plan');
    });

    // Unknown values are accepted; the service starts the Essentials trial for them.
    it.each(['essentials', 'professional', 'enterprise', '', undefined])('accepts plan %p', async (plan) => {
      expect(await errorsFor({ plan })).toEqual([]);
    });
  });

  describe('30-day Essentials trial (EE-75)', () => {
    const now = new Date('2026-12-02T09:00:00.000Z');
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

    beforeEach(() => {
      jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      ['essentials', 'essentials' as const],
      ['professional (old pricing link)', 'professional' as const],
      ['no plan', undefined],
      ['unknown plan', 'enterprise'],
    ])('starts every coop on an Essentials trial with limits on: %s', async (_label, plan) => {
      const { service, tx } = build();

      await service.onboard({ ...dto, plan }, '203.0.113.10');

      expect(tx.coop.create).toHaveBeenCalledTimes(1);
      const data = tx.coop.create.mock.calls[0][0].data;
      expect(data).toEqual(
        expect.objectContaining({
          name: dto.coopName,
          slug: dto.coopSlug,
          plan: 'ESSENTIALS',
          trialEndsAt: new Date(now.getTime() + THIRTY_DAYS_MS),
          planLimitsEnforced: true,
        }),
      );
      expect(data).not.toHaveProperty('billingMode');
    });
  });
});
