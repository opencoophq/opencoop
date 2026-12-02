// documents.service transitively imports @react-pdf/renderer (ESM-only) — mock the whole module
// This MUST appear before any imports that would trigger the chain
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { Test, TestingModule } from '@nestjs/testing';
import { MagicLinkService } from './magic-link.service';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { AuthEmailService } from './auth-email.service';
import { AuditService } from '../audit/audit.service';

// ============================================================================
// Shared fixtures
// ============================================================================

const SUCCESS_MESSAGE = { message: 'If an account exists, a login link has been sent' };

const janUser = {
  id: 'jan-user-id',
  email: 'jan@x.com',
  name: 'Jan Peeters',
  role: 'SHAREHOLDER',
  preferredLanguage: 'nl',
  emailVerified: new Date(),
  mfaEnabled: false,
  coopAdminOf: [],
};

// Shareholder linked to jan — userId set, email null (post-household-link state)
const janShareholderLinked = {
  id: 'jan-sh-1',
  coopId: 'coop-1',
  userId: janUser.id,
  email: null,
  firstName: 'Jan',
  lastName: 'Peeters',
};

// Second household shareholder, also linked to jan — userId set, email null
const marieShareholderLinked = {
  id: 'marie-sh-1',
  coopId: 'coop-1',
  userId: janUser.id,
  email: null,
  firstName: 'Marie',
  lastName: 'Peeters',
};

// True orphan shareholder: no userId, but has own email
const orphanShareholder = {
  id: 'orphan-sh-1',
  coopId: 'coop-2',
  userId: null,
  email: 'orphan@x.com',
  firstName: 'Orphan',
  lastName: 'User',
};

// ============================================================================
// Test suite
// ============================================================================

describe('MagicLinkService — requestMagicLink with household shareholders', () => {
  let service: MagicLinkService;
  let prisma: any;
  let emailService: any;

  // Track how many times user.create is called, and with what args
  let userCreateMock: jest.Mock;
  let shareholderFindFirstMock: jest.Mock;

  beforeEach(async () => {
    userCreateMock = jest.fn();
    shareholderFindFirstMock = jest.fn();

    prisma = {
      user: {
        findUnique: jest.fn(),
        create: userCreateMock,
        count: jest.fn().mockResolvedValue(0), // used in some tests to count users
      },
      shareholder: {
        findFirst: shareholderFindFirstMock,
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      magicLinkToken: {
        count: jest.fn().mockResolvedValue(0), // 0 recent tokens → no rate limit
        create: jest.fn().mockResolvedValue({ id: 'tok-1', token: 'abc123' }),
      },
      channel: {
        findFirst: jest.fn().mockResolvedValue(null), // no coop branding
      },
    };

    emailService = {
      sendPlatformEmail: jest.fn().mockResolvedValue(undefined),
    };

    const auditService = { log: jest.fn().mockResolvedValue(undefined) };
    const authEmailService = {
      getMagicLinkContent: jest.fn().mockReturnValue({
        subject: 's',
        heading: 'h',
        codeLine: 'Je inlogcode: {code}',
        body: 'b',
        button: 'btn',
        expiry: 'e',
        footer: 'f',
      }),
      getPasswordResetContent: jest.fn().mockReturnValue({
        subject: 's',
        heading: 'h',
        body: 'b',
        ignore: 'i',
        expiry: 'e',
        footer: 'f',
      }),
      sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
      sendWaitlistConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MagicLinkService,
        { provide: PrismaService, useValue: prisma },
        { provide: EmailService, useValue: emailService },
        { provide: AuthEmailService, useValue: authEmailService },
        { provide: AuditService, useValue: auditService },
        {
          provide: TokenService,
          useValue: {
            issueJwtForUser: jest.fn(),
            refreshAccessToken: jest.fn(),
            revokeAllSessions: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<MagicLinkService>(MagicLinkService);
  });

  // --------------------------------------------------------------------------
  // Test 1: shared-inbox User with multiple linked shareholders gets ONE email
  // --------------------------------------------------------------------------

  it('sends exactly one magic link to a User who has multiple household shareholders', async () => {
    // User exists with jan@x.com; two shareholders linked (userId=jan, email=null each)
    prisma.user.findUnique.mockResolvedValue(janUser);
    // shareholder.findFirst should NOT be called (user found directly)
    shareholderFindFirstMock.mockResolvedValue(null);

    const result = await service.requestMagicLink({ email: 'jan@x.com' });

    expect(result).toEqual(SUCCESS_MESSAGE);

    // Exactly one magic link email sent
    expect(emailService.sendPlatformEmail).toHaveBeenCalledTimes(1);
    expect(emailService.sendPlatformEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'jan@x.com', templateKey: 'magic-link' }),
    );

    // No user was auto-created (user was found directly)
    expect(userCreateMock).not.toHaveBeenCalled();

    // Orphan-shareholder fallback was NOT consulted (findFirst not needed when user exists)
    expect(shareholderFindFirstMock).not.toHaveBeenCalled();
  });

  // --------------------------------------------------------------------------
  // Test 2: linked shareholder (userId=set, email=null) MUST NOT trigger auto-creation
  // --------------------------------------------------------------------------

  it('does not auto-create a User for a linked shareholder (userId set, email null)', async () => {
    // No user exists for this email
    prisma.user.findUnique.mockResolvedValue(null);

    // The orphan-lookup query looks for shareholders where email matches AND userId=null.
    // A linked shareholder has email=null, so a string equality match is impossible.
    // We simulate this correctly: return null (no orphan found for this email).
    shareholderFindFirstMock.mockResolvedValue(null);

    const result = await service.requestMagicLink({ email: 'marie@nonexistent.com' });

    // Returns the generic success message (silent — no email enumeration)
    expect(result).toEqual(SUCCESS_MESSAGE);

    // No user was created
    expect(userCreateMock).not.toHaveBeenCalled();

    // No email was sent (no user to send to)
    expect(emailService.sendPlatformEmail).not.toHaveBeenCalled();

    // The orphan-lookup WAS called with the right filter — userId: null AND email match
    expect(shareholderFindFirstMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: null,
          email: expect.objectContaining({ equals: 'marie@nonexistent.com' }),
        }),
      }),
    );
  });

  // --------------------------------------------------------------------------
  // Test 3: true orphan (userId=null, email set) STILL triggers auto-creation
  // --------------------------------------------------------------------------

  it('orphan fallback still works for a true orphan shareholder (userId=null, email set)', async () => {
    // No User account yet for orphan@x.com
    prisma.user.findUnique.mockResolvedValue(null);

    // The orphan-lookup finds a real orphan: userId=null, email='orphan@x.com'
    shareholderFindFirstMock.mockResolvedValue(orphanShareholder);

    // Simulate the user.create returning the new user
    const createdUser = {
      id: 'new-orphan-user-id',
      email: 'orphan@x.com',
      name: 'Orphan User',
      role: 'SHAREHOLDER',
      preferredLanguage: 'nl',
      emailVerified: new Date(),
      mfaEnabled: false,
      coopAdminOf: [],
    };
    userCreateMock.mockResolvedValue(createdUser);

    const result = await service.requestMagicLink({ email: 'orphan@x.com' });

    // Returns the generic success message
    expect(result).toEqual(SUCCESS_MESSAGE);

    // A new User was created from the orphan shareholder data
    expect(userCreateMock).toHaveBeenCalledTimes(1);
    expect(userCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'orphan@x.com',
          name: 'Orphan User',
          role: 'SHAREHOLDER',
        }),
      }),
    );

    // Email was sent
    expect(emailService.sendPlatformEmail).toHaveBeenCalledTimes(1);
    expect(emailService.sendPlatformEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'orphan@x.com', templateKey: 'magic-link' }),
    );

    // The orphan shareholder was linked (updateMany called)
    expect(prisma.shareholder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: null,
          email: expect.objectContaining({ equals: 'orphan@x.com' }),
        }),
        data: expect.objectContaining({ userId: createdUser.id }),
      }),
    );
  });

  // --------------------------------------------------------------------------
  // Test 4: orphan lookup filter is correct — userId must be null
  // --------------------------------------------------------------------------

  it('orphan lookup always filters by userId: null, preventing linked shareholders from triggering auto-creation', async () => {
    // No user found by email
    prisma.user.findUnique.mockResolvedValue(null);
    // No orphan found (because linked shareholders have email=null, not the queried email)
    shareholderFindFirstMock.mockResolvedValue(null);

    await service.requestMagicLink({ email: 'anyone@x.com' });

    // The query MUST include both userId: null and email filter
    const call = shareholderFindFirstMock.mock.calls[0][0];
    expect(call.where).toMatchObject({
      userId: null,
      email: expect.objectContaining({ equals: 'anyone@x.com' }),
    });

    // No spurious user creation
    expect(userCreateMock).not.toHaveBeenCalled();
  });

  it('labels the sign-in mail and records the coop when the slug resolves', async () => {
    prisma.user.findUnique.mockResolvedValue(janUser);
    prisma.channel.findFirst.mockResolvedValue({
      primaryColor: '#112233',
      coop: { id: 'coop-9', name: 'Zonnecoop' },
    });

    await service.requestMagicLink({ email: 'jan@x.com', coopSlug: 'zonnecoop' });

    expect(emailService.sendPlatformEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'jan@x.com',
        templateKey: 'magic-link',
        coopId: 'coop-9',
        senderName: 'Zonnecoop',
      }),
    );
    const sent = emailService.sendPlatformEmail.mock.calls[0][0];
    const token = prisma.magicLinkToken.create.mock.calls[0][0].data.token;
    expect(sent).not.toHaveProperty('code');
    expect(sent.html).toContain(token);
    expect(sent.subject).not.toContain(token);
    expect(sent.templateKey).not.toContain(token);
  });
});

// ============================================================================
// AuthService.getProfile — hasChargeCards nav-reachability flag
// ============================================================================

describe('AuthService — getProfile hasChargeCards flag', () => {
  function buildService(prisma: any) {
    return new AuthService(
      prisma,
      {} as any, // usersService (unused by getProfile)
      {} as any, // jwtService
      {} as any, // emailService
      {} as any, // authEmail
      {} as any, // coopsService
      {} as any, // auditService
      {} as any, // tokenService
    );
  }

  function buildAdminUser() {
    return {
      id: 'admin-1',
      role: 'COOP_ADMIN',
      coopAdminOf: [
        {
          coop: {
            id: 'coop-1',
            name: 'Demo coop',
            slug: 'demo',
            active: true,
            plan: 'FREE',
            trialEndsAt: null,
            chargeCardsEnabled: false,
            channels: [],
          },
          role: { name: 'Admin', permissions: {} },
        },
      ],
      shareholders: [],
      registeredShareholders: [],
      emailVerified: new Date(),
      emailVerifyToken: null,
      passwordHash: null,
      emailVerifyExpires: null,
      passwordResetToken: null,
      passwordResetExpires: null,
      mfaSecret: null,
      mfaRecoveryCodes: null,
      googleId: null,
      appleId: null,
    };
  }

  it('is true when the coop has a non-cancelled charge card, even with the feature off', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(buildAdminUser()) },
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          plan: 'FREE',
          trialEndsAt: null,
          subscription: null,
          _count: { chargeCards: 2 },
        }),
      },
    };

    const result = await buildService(prisma).getProfile('admin-1');

    expect(result.adminCoops).toHaveLength(1);
    expect(result.adminCoops[0].chargeCardsEnabled).toBe(false);
    expect(result.adminCoops[0].hasChargeCards).toBe(true);
    // The count query excludes CANCELLED cards (checked at the Prisma query
    // level, not re-verified here — this fixture only pins the boolean it
    // produces).
    expect(prisma.coop.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'coop-1' },
        select: expect.objectContaining({
          _count: { select: { chargeCards: { where: { status: { not: 'CANCELLED' } } } } },
        }),
      }),
    );
  });

  it('is false when the coop has no non-cancelled charge cards', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(buildAdminUser()) },
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          plan: 'FREE',
          trialEndsAt: null,
          subscription: null,
          _count: { chargeCards: 0 },
        }),
      },
    };

    const result = await buildService(prisma).getProfile('admin-1');

    expect(result.adminCoops[0].hasChargeCards).toBe(false);
  });

  it('exposes the dividend flags, with the cap rate as a percent', async () => {
    const user = buildAdminUser();
    Object.assign(user.coopAdminOf[0].coop, {
      dividendCapEnabled: true,
      dividendCapRate: '0.0600',
      dividendSepaExportEnabled: false,
    });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      coop: {
        findUnique: jest.fn().mockResolvedValue({
          plan: 'FREE',
          trialEndsAt: null,
          subscription: null,
          _count: { chargeCards: 0 },
        }),
      },
    };

    const result = await buildService(prisma).getProfile('admin-1');

    expect(result.adminCoops[0]).toEqual(
      expect.objectContaining({
        dividendCapEnabled: true,
        dividendCapRate: 6,
        dividendSepaExportEnabled: false,
      }),
    );
    const select = prisma.user.findUnique.mock.calls[0][0].include.coopAdminOf.include.coop.select;
    expect(select).toEqual(
      expect.objectContaining({
        dividendCapEnabled: true,
        dividendCapRate: true,
        dividendSepaExportEnabled: true,
      }),
    );
  });
});

// ============================================================================
// AuthService.getProfile — shareholderCoops.hasChargeCards (nav-reachability
// mirror of adminCoops.hasChargeCards, for the shareholder-side nav entry)
// ============================================================================

describe('AuthService — getProfile shareholderCoops.hasChargeCards flag', () => {
  function buildService(prisma: any) {
    return new AuthService(
      prisma,
      {} as any, // usersService (unused by getProfile)
      {} as any, // jwtService
      {} as any, // emailService
      {} as any, // authEmail
      {} as any, // coopsService
      {} as any, // auditService
      {} as any, // tokenService
    );
  }

  function buildShareholderUser(chargeCardsCount: number) {
    return {
      id: 'user-1',
      role: 'INDIVIDUAL',
      coopAdminOf: [],
      shareholders: [
        {
          id: 'sh-1',
          type: 'INDIVIDUAL',
          registrations: [],
          dividendPayouts: [],
          coop: {
            id: 'coop-1',
            name: 'Demo coop',
            slug: 'demo',
            bankIban: null,
            bankBic: null,
            minimumHoldingPeriod: 0,
            chargeCardsEnabled: false,
            channels: [],
          },
          _count: { chargeCards: chargeCardsCount },
        },
      ],
      registeredShareholders: [],
      emailVerified: new Date(),
      emailVerifyToken: null,
      passwordHash: null,
      emailVerifyExpires: null,
      passwordResetToken: null,
      passwordResetExpires: null,
      mfaSecret: null,
      mfaRecoveryCodes: null,
      googleId: null,
      appleId: null,
    };
  }

  it('is true when the shareholder has a non-cancelled charge card, even with the feature off', async () => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(buildShareholderUser(1)) } };

    const result = await buildService(prisma).getProfile('user-1');

    expect(result.shareholderCoops).toHaveLength(1);
    expect(result.shareholderCoops[0].chargeCardsEnabled).toBe(false);
    expect(result.shareholderCoops[0].hasChargeCards).toBe(true);
  });

  it('is false when the shareholder has no non-cancelled charge cards', async () => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(buildShareholderUser(0)) } };

    const result = await buildService(prisma).getProfile('user-1');

    expect(result.shareholderCoops[0].hasChargeCards).toBe(false);
  });
});

describe('AuthService — getProfile dividend cap fields', () => {
  it('returns the cap figures of each payout and the period cap rate as numbers or null', async () => {
    const payout = (over: Record<string, unknown>) => ({
      id: 'p1',
      grossAmount: '60.00',
      withholdingTax: '18.00',
      netAmount: '42.00',
      uncappedGrossAmount: null,
      paidInCapital: null,
      capAmount: null,
      dividendPeriod: { id: 'd1', year: 2025, capRate: null, coop: { name: 'Demo coop' } },
      ...over,
    });
    const user = {
      id: 'user-1',
      role: 'INDIVIDUAL',
      coopAdminOf: [],
      shareholders: [
        {
          id: 'sh-1',
          type: 'INDIVIDUAL',
          registrations: [],
          dividendPayouts: [
            payout({
              uncappedGrossAmount: '100.00',
              paidInCapital: '1000.00',
              capAmount: '60.00',
              dividendPeriod: {
                id: 'd1',
                year: 2025,
                capRate: '0.0600',
                coop: { name: 'Demo coop' },
              },
            }),
            payout({ id: 'p2' }),
          ],
          coop: { id: 'coop-1', name: 'Demo coop', slug: 'demo', channels: [] },
          _count: { chargeCards: 0 },
        },
      ],
      registeredShareholders: [
        {
          id: 'minor-1',
          type: 'MINOR',
          registrations: [],
          dividendPayouts: [payout({ id: 'p3', capAmount: '6.00' })],
          coop: { id: 'coop-1', name: 'Demo coop', slug: 'demo', channels: [] },
        },
      ],
      emailVerified: new Date(),
      emailVerifyToken: null,
      passwordHash: null,
      googleId: null,
      appleId: null,
    };
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(user) } };
    const service = new AuthService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.getProfile('user-1');

    const [capped, uncapped] = result.shareholders[0].dividendPayouts;
    expect(capped).toEqual(
      expect.objectContaining({
        grossAmount: '60.00',
        uncappedGrossAmount: 100,
        paidInCapital: 1000,
        capAmount: 60,
      }),
    );
    expect(capped.dividendPeriod.capRate).toBe(0.06);
    expect(uncapped).toEqual(
      expect.objectContaining({ uncappedGrossAmount: null, paidInCapital: null, capAmount: null }),
    );
    expect(uncapped.dividendPeriod.capRate).toBeNull();
    expect(result.minorShareholders[0].dividendPayouts[0].capAmount).toBe(6);
  });
});
