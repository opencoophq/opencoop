import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { EmailService } from '../email/email.service';
import { AuthEmailService } from './auth-email.service';
import { CoopsService } from '../coops/coops.service';
import {
  computeTotalPaid,
  computeVestedShares,
  TERMS_VERSION,
  DPA_VERSION,
  DEFAULT_ROLES,
  DEFAULT_COOP_COUNTRY,
} from '@opencoop/shared';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { OnboardingDto } from './dto/onboarding.dto';
import { UpgradeToAdultDto } from './dto/upgrade-to-adult.dto';
import { WaitlistDto } from './dto/waitlist.dto';
import { randomBytes } from 'crypto';
import { hashToken } from '../../common/crypto/hash-token';
import { decryptMfaSecret, hashRecoveryCode } from '../../common/crypto';
import * as OTPAuth from 'otpauth';
import { AuditService } from '../audit/audit.service';
import { TokenService } from './token.service';
import {
  HostSessionScope,
  accountChangeOnPlatformOnly,
  sameScope,
  scopeFromClaims,
} from './host-session-scope';
import { AppUrlService } from '../../common/urls/app-url.service';
import { activePendingEmail, CLEAR_PENDING_EMAIL } from './pending-email';
import { DROP_UNPROVEN_CREDENTIALS, proveMailbox, revokeUnprovenAccess } from './mailbox-proof';
import { computeIsReadOnly } from './compute-readonly';
import { assertNotDemoAccount, isDemoAccountEmail } from '../../common/demo/demo-account';
import { countryFromAddress } from '../email/coop-signup-notice';
import * as Sentry from '@sentry/nestjs';
import { recordSlug } from '../custom-domains/slug-history';
import { toMemberShareholder } from '../shareholders/member-shareholder.serializer';

/** Length of the self-signup Essentials trial. */
export const ONBOARDING_TRIAL_DAYS = 30;

const VERIFY_TOKEN_INVALID = 'Invalid or expired verification token';
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

/**
 * Confirming the address drops any password from before it. This one-time token goes back
 * to the browser that confirmed, so the owner can choose a password at /reset-password.
 */
function newPasswordSetupToken() {
  const token = randomBytes(32).toString('hex');
  return {
    token,
    data: {
      passwordResetToken: hashToken(token),
      passwordResetExpires: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    },
  };
}

/**
 * True when `err` is a Prisma unique-constraint violation (P2002) on `field`.
 * Prisma reports the target as a field list or as a constraint name
 * such as `users_email_key`, depending on the driver.
 */
function isUniqueViolationOn(err: unknown, field: string): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }
  const target = err.meta?.target;
  if (Array.isArray(target)) return target.length === 1 && target[0] === field;
  if (typeof target === 'string') return target === field || target.endsWith(`_${field}_key`);
  return false;
}

/**
 * Maps a unique violation from a concurrent signup to the same 409 the
 * pre-checks in `onboard` throw, so a race reveals nothing extra.
 */
function rethrowSignupConflict(err: unknown): never {
  if (isUniqueViolationOn(err, 'email')) throw new ConflictException('Email already registered');
  if (isUniqueViolationOn(err, 'slug')) throw new ConflictException('Slug already in use');
  throw err;
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private usersService: UsersService,
    private jwtService: JwtService,
    private emailService: EmailService,
    private authEmail: AuthEmailService,
    private coopsService: CoopsService,
    private auditService: AuditService,
    private tokenService: TokenService,
    private readonly urls: AppUrlService,
  ) {}

  async validateUser(email: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });

    if (!user || !user.passwordHash) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      return null;
    }

    return user;
  }

  /**
   * Public wrapper for issueJwtForUser, used by WebAuthn and OAuth flows
   * that authenticate users outside of AuthService.
   */
  issueJwtForUserPublic(
    user: {
      id: string;
      email: string;
      name: string | null;
      role: string;
      preferredLanguage: string;
      emailVerified: Date | null;
      mfaEnabled?: boolean;
      coopAdminOf?: {
        coopId: string;
        permissionOverrides?: any;
        roles: { role: { permissions: any } }[];
      }[];
    },
    scope: HostSessionScope | null = null,
  ) {
    return this.tokenService.issueJwtForUser(user, false, undefined, scope);
  }

  /** `scope`: the request's host scope (CD-6); null on the platform. Same for the methods below. */
  async login(
    loginDto: LoginDto,
    ip?: string,
    userAgent?: string,
    scope: HostSessionScope | null = null,
  ) {
    const user = await this.validateUser(loginDto.email, loginDto.password);

    if (!user) {
      await this.auditService.log({
        entity: 'Auth',
        entityId: loginDto.email,
        action: 'LOGIN_FAILED',
        changes: [{ field: 'method', oldValue: null, newValue: 'password' }],
        ipAddress: ip,
        userAgent,
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.auditService.log({
      entity: 'Auth',
      entityId: user.id,
      action: 'LOGIN',
      changes: [{ field: 'method', oldValue: null, newValue: 'password' }],
      actorId: user.id,
      ipAddress: ip,
      userAgent,
    });

    // A verified member signs in even when linking fails; the next sign-in links again.
    if (user.emailVerified) {
      await this.linkOrphanShareholders(user.id, user.email).catch((err) =>
        console.error('Failed to link orphan shareholders:', err.message),
      );
    }

    return this.tokenService.issueJwtForUser(user, false, undefined, scope);
  }

  async register(
    registerDto: RegisterDto,
    ip?: string,
    userAgent?: string,
    scope: HostSessionScope | null = null,
  ) {
    const existingUser = await this.prisma.user.findUnique({
      where: { email: registerDto.email.toLowerCase() },
    });

    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(registerDto.password, 12);
    const emailVerifyToken = randomBytes(32).toString('hex');

    let user;
    try {
      user = await this.prisma.user.create({
        data: {
          email: registerDto.email.toLowerCase(),
          name: registerDto.name,
          passwordHash,
          preferredLanguage: registerDto.preferredLanguage || 'nl',
          emailVerifyToken: hashToken(emailVerifyToken),
          emailVerifyExpires: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
        },
      });
    } catch (err) {
      // A concurrent request created the same email after our check. Answer
      // exactly as the check above does, so the race reveals nothing extra.
      if (isUniqueViolationOn(err, 'email')) {
        throw new ConflictException('Email already registered');
      }
      throw err;
    }

    await this.auditService.log({
      entity: 'Auth',
      entityId: user.id,
      action: 'REGISTER',
      changes: [{ field: 'email', oldValue: null, newValue: registerDto.email }],
      actorId: user.id,
      ipAddress: ip,
      userAgent,
    });

    // Send verification email (non-blocking)
    this.authEmail
      .sendVerificationEmail(user.email, emailVerifyToken, registerDto.preferredLanguage || 'nl')
      .catch((err) => {
        console.error('Failed to send verification email:', err.message);
      });

    return this.tokenService.issueJwtForUser(
      {
        ...user,
        emailVerified: null,
        coopAdminOf: [],
      },
      false,
      undefined,
      scope,
    );
  }

  async onboard(onboardingDto: OnboardingDto, ip?: string, userAgent?: string) {
    if (onboardingDto.termsAccepted !== true || onboardingDto.dpaAccepted !== true) {
      throw new BadRequestException(
        'You must accept the terms and conditions and the data processing agreement',
      );
    }
    const acceptedAt = new Date();

    const email = onboardingDto.email.toLowerCase();

    // Check email uniqueness
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    // Check slug uniqueness
    const existingCoop = await this.prisma.coop.findUnique({
      where: { slug: onboardingDto.coopSlug },
    });
    if (existingCoop) {
      throw new ConflictException('Slug already in use');
    }

    const passwordHash = await bcrypt.hash(onboardingDto.password, 12);
    const ogmPrefix = await this.coopsService.generateUniqueOgmPrefix();
    const emailVerifyToken = randomBytes(32).toString('hex');
    // One trial for everyone (EE-75): every self-signup coop starts a 30-day
    // Essentials trial with plan limits on, whatever plan the pricing link named.
    // Upgrading to Professional happens later through Stripe checkout.
    const coopPlan = 'ESSENTIALS' as const;
    const trialEndsAt = new Date(Date.now() + ONBOARDING_TRIAL_DAYS * 24 * 60 * 60 * 1000);

    const result = await this.prisma
      .$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            name: onboardingDto.name,
            passwordHash,
            role: 'COOP_ADMIN',
            preferredLanguage: onboardingDto.preferredLanguage || 'nl',
            termsAcceptedAt: acceptedAt,
            termsVersion: TERMS_VERSION,
            dpaAcceptedAt: acceptedAt,
            dpaVersion: DPA_VERSION,
            emailVerifyToken: hashToken(emailVerifyToken),
            emailVerifyExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });

        const coop = await tx.coop.create({
          data: {
            name: onboardingDto.coopName,
            slug: onboardingDto.coopSlug,
            country: onboardingDto.country ?? DEFAULT_COOP_COUNTRY,
            active: true,
            plan: coopPlan,
            trialEndsAt,
            planLimitsEnforced: true,
            ogmPrefix,
            // No history yet, so the register is complete from the start: no backfill.
            registerInitialisedAt: new Date(),
          },
        });

        // Slugs are never released: the history row makes this one permanent.
        await recordSlug(tx, coop.id, coop.slug);

        // Create default roles for the new coop, sourced from the single
        // shared list so adding/removing a permission keeps preset roles
        // consistent across the codebase.
        const roles = await Promise.all(
          Object.entries(DEFAULT_ROLES).map(([name, permissions]) =>
            tx.coopRole.create({
              data: {
                coopId: coop.id,
                name,
                permissions: permissions as unknown as Prisma.InputJsonValue,
                isDefault: true,
              },
            }),
          ),
        );

        const adminRole = roles.find((r) => r.name === 'Admin')!;

        const coopAdmin = await tx.coopAdmin.create({
          data: {
            userId: user.id,
            coopId: coop.id,
          },
        });
        await tx.coopAdminRole.create({
          data: { coopAdminId: coopAdmin.id, roleId: adminRole.id },
        });

        // Create default channel for the new coop
        await tx.channel.create({
          data: {
            coopId: coop.id,
            slug: 'default',
            name: onboardingDto.coopName,
            isDefault: true,
          },
        });

        return { user, coop };
      })
      .catch(rethrowSignupConflict);

    await this.auditService.log({
      coopId: result.coop.id,
      entity: 'Coop',
      entityId: result.coop.id,
      action: 'CREATE',
      changes: [
        { field: 'name', oldValue: null, newValue: result.coop.name },
        { field: 'slug', oldValue: null, newValue: result.coop.slug },
        { field: 'country', oldValue: null, newValue: result.coop.country },
        { field: 'plan', oldValue: null, newValue: result.coop.plan },
        { field: 'adminEmail', oldValue: null, newValue: result.user.email },
        { field: 'source', oldValue: null, newValue: 'self-signup' },
        { field: 'termsVersion', oldValue: null, newValue: TERMS_VERSION },
        { field: 'dpaVersion', oldValue: null, newValue: DPA_VERSION },
        { field: 'acceptedAt', oldValue: null, newValue: acceptedAt.toISOString() },
      ],
      actorId: result.user.id,
      ipAddress: ip,
      userAgent,
    });

    // Send verification email (non-blocking)
    this.authEmail
      .sendVerificationEmail(
        result.user.email,
        emailVerifyToken,
        onboardingDto.preferredLanguage || 'nl',
      )
      .catch((err) => {
        console.error('Failed to send verification email:', err.message);
      });

    // Internal notice. Must not block or fail signup — notifyCoopCreated
    // swallows SMTP errors; the try/catch covers a synchronous throw.
    try {
      this.emailService.notifyCoopCreated({
        coopId: result.coop.id,
        name: result.coop.name,
        slug: result.coop.slug,
        plan: result.coop.plan,
        legalForm: result.coop.legalForm,
        country: countryFromAddress(result.coop.coopAddress),
        adminEmail: result.user.email,
        language: result.user.preferredLanguage,
        createdAt: result.coop.createdAt,
        source: 'self-signup',
      });
    } catch (err) {
      console.error('Failed to send coop signup notification:', (err as Error)?.message ?? err);
      Sentry.captureException(err);
    }

    // New coop creator gets full Admin permissions
    const adminPermissions = DEFAULT_ROLES.Admin;

    const tokenResult = await this.tokenService.issueJwtForUser({
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      role: result.user.role,
      preferredLanguage: result.user.preferredLanguage,
      emailVerified: null,
      coopAdminOf: [
        {
          coopId: result.coop.id,
          permissionOverrides: null,
          roles: [{ role: { permissions: adminPermissions } }],
        },
      ],
    });

    return {
      ...tokenResult,
      coop: {
        id: result.coop.id,
        name: result.coop.name,
        slug: result.coop.slug,
      },
    };
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: forgotPasswordDto.email.toLowerCase() },
    });

    // Always return success to prevent email enumeration
    if (!user) {
      return { message: 'If an account exists, a password reset email has been sent' };
    }
    // The demo logins are listed publicly on /demo, so this reveals nothing.
    assertNotDemoAccount(user.email);

    const resetToken = randomBytes(32).toString('hex');
    const resetExpires = new Date(Date.now() + PASSWORD_RESET_TTL_MS);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: hashToken(resetToken),
        passwordResetExpires: resetExpires,
      },
    });

    const baseUrl = this.urls.platformBaseUrl();
    const resetUrl = `${baseUrl}/reset-password?token=${resetToken}`;
    const t = this.authEmail.getPasswordResetContent(user.preferredLanguage);

    await this.emailService.sendPlatformEmail({
      to: user.email,
      subject: t.subject,
      templateKey: 'password-reset',
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"><style>body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; } h1 { color: #1e40af; }</style></head>
        <body>
          <h1>${t.heading}</h1>
          <p>${t.body}</p>
          <p><a href="${resetUrl}">${resetUrl}</a></p>
          <p>${t.ignore}</p>
          <p>${t.expiry}</p>
          <hr><p style="color: #666; font-size: 12px;">${t.footer}</p>
        </body>
        </html>
      `,
    });

    return { message: 'If an account exists, a password reset email has been sent' };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto, ip?: string, userAgent?: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        passwordResetToken: hashToken(resetPasswordDto.token),
        passwordResetExpires: {
          gt: new Date(),
        },
      },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired reset token');
    }
    assertNotDemoAccount(user.email);

    const passwordHash = await bcrypt.hash(resetPasswordDto.password, 12);

    if (user.emailVerified) {
      // Revoke first: if the password write then fails, sessions are gone and
      // the old password still holds, which fails closed.
      await this.tokenService.revokeAllSessions(user.id);

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordResetToken: null,
          passwordResetExpires: null,
        },
      });
    } else {
      // The reset link was mailed to the current address, so it proves that mailbox.
      const proven = await this.prisma.$transaction((tx) =>
        proveMailbox(tx, user, { passwordHash }, { passwordResetToken: user.passwordResetToken }),
      );
      if (!proven) throw new BadRequestException('Invalid or expired reset token');
    }

    await this.auditService.log({
      entity: 'Auth',
      entityId: user.id,
      action: 'PASSWORD_RESET',
      changes: [{ field: 'passwordHash', oldValue: '***', newValue: '***' }],
      actorId: user.id,
      ipAddress: ip,
      userAgent,
    });

    return { message: 'Password reset successfully' };
  }

  async verifyEmail(token: string) {
    const tokenHash = hashToken(token);
    const user = await this.prisma.user.findFirst({
      where: {
        emailVerifyToken: tokenHash,
        emailVerifyExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestException(VERIFY_TOKEN_INVALID);
    }

    if (user.pendingEmail) {
      return this.applyPendingLoginEmail(user, user.pendingEmail, tokenHash);
    }

    const setup = newPasswordSetupToken();
    await this.prisma.$transaction(async (tx) => {
      const proven = await proveMailbox(tx, user, setup.data, {
        pendingEmail: null,
        emailVerifyToken: tokenHash,
        emailVerifyExpires: { gt: new Date() },
      });
      if (!proven) throw new BadRequestException(VERIFY_TOKEN_INVALID);
    });

    return { message: 'Email verified successfully', passwordSetupToken: setup.token };
  }

  /**
   * The verify link reached the new address, so it becomes the login email.
   * Everything issued for the old address dies with it: unused magic links,
   * reset links, refresh tokens, and access tokens (via the sessionVersion
   * bump).
   *
   * The switch claims exactly the change this token was issued for, inside
   * one transaction with the revocations and the audit entry. A cancel, a
   * newer request or a second click in between leaves nothing to claim, so
   * that request fails with 400 and no stale address is applied.
   */
  private async applyPendingLoginEmail(
    user: { id: string; email: string; emailVerified: Date | null },
    newEmail: string,
    tokenHash: string,
  ) {
    const { id: userId, email: oldEmail } = user;
    // The old address was never proven, so nothing set up under it may carry over.
    const setup = user.emailVerified ? null : newPasswordSetupToken();
    const thisChange = { id: userId, emailVerifyToken: tokenHash, pendingEmail: newEmail };

    // Drops only this change: a newer request or a cancel keeps its own state.
    const dropAsTaken = async (): Promise<never> => {
      await this.prisma.user.updateMany({ where: thisChange, data: CLEAR_PENDING_EMAIL });
      throw new ConflictException('This email is already in use');
    };

    const taken = await this.prisma.user.findUnique({ where: { email: newEmail } });
    if (taken && taken.id !== userId) {
      return dropAsTaken();
    }

    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.user.updateMany({
          where: { ...thisChange, emailVerifyExpires: { gt: now } },
          data: {
            email: newEmail,
            pendingEmail: null,
            emailVerified: now,
            emailVerifyToken: null,
            emailVerifyExpires: null,
            passwordResetToken: null,
            passwordResetExpires: null,
            ...(setup && { ...DROP_UNPROVEN_CREDENTIALS, ...setup.data }),
            sessionVersion: { increment: 1 },
          },
        });
        if (claimed.count !== 1) {
          throw new BadRequestException(VERIFY_TOKEN_INVALID);
        }
        await tx.magicLinkToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        if (setup) await revokeUnprovenAccess(tx, userId, now);
        await this.auditService.log(
          {
            entity: 'User',
            entityId: userId,
            action: 'UPDATE',
            changes: [{ field: 'email', oldValue: oldEmail, newValue: newEmail }],
            actorId: userId,
          },
          tx,
        );
      });
    } catch (err) {
      // Another account took the address between the check and the write.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return dropAsTaken();
      }
      throw err;
    }

    return {
      message: 'Email verified successfully',
      ...(setup && { passwordSetupToken: setup.token }),
    };
  }

  /**
   * `scopeCoopId` (host-scoped session, CD-6) limits admin coops, shareholdings and
   * guarded minors to that coop. Undefined: everything, as before.
   */
  async getProfile(userId: string, scopeCoopId?: string) {
    const inScope = scopeCoopId ? { coopId: scopeCoopId } : {};
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        coopAdminOf: {
          ...(scopeCoopId && { where: inScope }),
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                active: true,
                plan: true,
                trialEndsAt: true,
                chargeCardsEnabled: true,
                volunteersEnabled: true,
                formalRegisterEnabled: true,
                channels: {
                  where: { isDefault: true },
                  select: { logoUrl: true },
                  take: 1,
                },
              },
            },
            role: {
              select: { name: true, permissions: true },
            },
          },
        },
        shareholders: {
          ...(scopeCoopId && { where: inScope }),
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                bankIban: true,
                bankBic: true,
                minimumHoldingPeriod: true,
                chargeCardsEnabled: true,
                volunteersEnabled: true,
                channels: {
                  where: { isDefault: true },
                  select: { logoUrl: true },
                  take: 1,
                },
              },
            },
            // Excludes CANCELLED, mirroring adminCoops.hasChargeCards: a
            // shareholder who still holds a card keeps the nav entry even
            // after an admin switches the feature off for the coop.
            _count: { select: { chargeCards: { where: { status: { not: 'CANCELLED' } } } } },
            registrations: {
              include: {
                shareClass: true,
                project: true,
                payments: { orderBy: { bankDate: 'asc' } },
                giftClaimedByShareholder: {
                  select: { id: true, firstName: true, lastName: true },
                },
              },
            },
            // Newest year first, like the admin dividends list. A period is
            // unique per coop and year, so this is one row per year per coop.
            dividendPayouts: {
              include: {
                dividendPeriod: {
                  include: {
                    coop: { select: { name: true } },
                  },
                },
              },
              orderBy: { dividendPeriod: { year: 'desc' } },
            },
            documents: {
              orderBy: { generatedAt: 'desc' },
            },
          },
        },
        registeredShareholders: {
          where: { type: 'MINOR', ...inScope },
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                bankIban: true,
                bankBic: true,
                minimumHoldingPeriod: true,
                channels: {
                  where: { isDefault: true },
                  select: { logoUrl: true },
                  take: 1,
                },
              },
            },
            registrations: {
              include: {
                shareClass: true,
                project: true,
                payments: { orderBy: { bankDate: 'asc' } },
                giftClaimedByShareholder: {
                  select: { id: true, firstName: true, lastName: true },
                },
              },
            },
            // Newest year first, like the admin dividends list. A period is
            // unique per coop and year, so this is one row per year per coop.
            dividendPayouts: {
              include: {
                dividendPeriod: {
                  include: {
                    coop: { select: { name: true } },
                  },
                },
              },
              orderBy: { dividendPeriod: { year: 'desc' } },
            },
            documents: {
              orderBy: { generatedAt: 'desc' },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    // Exclude sensitive fields
    const {
      passwordHash,
      emailVerifyToken,
      emailVerifyExpires,
      passwordResetToken,
      passwordResetExpires,
      mfaSecret,
      mfaRecoveryCodes,
      ...safeUser
    } = user;

    // SYSTEM_ADMIN can manage all coops, not just ones they're explicitly assigned to
    let adminCoopsRaw = user.coopAdminOf.map((ca) => ca.coop);
    if (user.role === 'SYSTEM_ADMIN') {
      adminCoopsRaw = await this.prisma.coop.findMany({
        select: {
          id: true,
          name: true,
          slug: true,
          active: true,
          plan: true,
          trialEndsAt: true,
          chargeCardsEnabled: true,
          volunteersEnabled: true,
          formalRegisterEnabled: true,
          channels: { where: { isDefault: true }, select: { logoUrl: true }, take: 1 },
        },
        orderBy: { name: 'asc' },
      });
    }

    // Compute isReadOnly for each coop
    const adminCoops = await Promise.all(
      adminCoopsRaw.map(async (coop) => {
        const full = await this.prisma.coop.findUnique({
          where: { id: coop.id },
          select: {
            plan: true,
            trialEndsAt: true,
            // Without billingMode an invoiced coop would be judged as a Stripe coop.
            billingMode: true,
            subscription: { select: { status: true, lapsedAt: true } },
            // Excludes CANCELLED: a coop that tried the feature, cancelled every
            // card and switched it off should not keep the nav entry forever.
            _count: { select: { chargeCards: { where: { status: { not: 'CANCELLED' } } } } },
          },
        });
        const isReadOnly = full ? computeIsReadOnly(full) : false;
        const { channels, ...rest } = coop as typeof coop & {
          channels?: { logoUrl: string | null }[];
        };
        return {
          ...rest,
          logoUrl: channels?.[0]?.logoUrl ?? null,
          plan: full?.plan ?? 'FREE',
          trialEndsAt: full?.trialEndsAt?.toISOString() ?? undefined,
          billingMode: full?.billingMode ?? 'STRIPE',
          // Lets the dashboard hide the "trial ends" notice once a plan is paid.
          subscriptionStatus: full?.subscription?.status ?? null,
          isReadOnly,
          // The nav entry shows for a disabled coop that still holds cards: the
          // nightly sync keeps blocking them even after an admin switches the
          // feature off, so the to-do list must stay reachable from the nav.
          hasChargeCards: (full?._count.chargeCards ?? 0) > 0,
        };
      }),
    );

    const emailVerified = !!user.emailVerified;

    // C5: Compute sharesOwned for each BUY registration so frontend doesn't fall back to quantity.
    // Every shareholder row goes through toMemberShareholder (an allowlist): this is a
    // member-facing response, and admin-only data such as internal notes must not leak.
    const shareholdersWithComputed = safeUser.shareholders.map((s) =>
      toMemberShareholder({
        ...s,
        registrations: s.registrations.map((reg) => {
          if (reg.payments) {
            const totalPaid = computeTotalPaid(reg.payments);
            const pricePerShare = Number(reg.pricePerShare);
            const sharesOwned = computeVestedShares(totalPaid, pricePerShare, reg.quantity);
            return {
              ...reg,
              totalPaid,
              sharesOwned,
              sharesRemaining: reg.quantity - sharesOwned,
              fullyPaid: totalPaid >= Number(reg.totalAmount),
            };
          }
          return reg;
        }),
      }),
    );

    // Sort shareholders: INDIVIDUAL first, then COMPANY, then MINOR
    // This ensures dashboard pages (which use shareholders[0]) show the user's own record
    const typePriority = { INDIVIDUAL: 0, COMPANY: 1, MINOR: 2 };
    shareholdersWithComputed.sort(
      (a, b) => (typePriority[a.type] ?? 9) - (typePriority[b.type] ?? 9),
    );

    // Compute vested shares for minor shareholders too
    const minorShareholdersWithComputed =
      safeUser.registeredShareholders?.map((s) =>
        toMemberShareholder({
          ...s,
          registrations: s.registrations.map((reg) => {
            if (reg.payments) {
              const totalPaid = computeTotalPaid(reg.payments);
              const pricePerShare = Number(reg.pricePerShare);
              const sharesOwned = computeVestedShares(totalPaid, pricePerShare, reg.quantity);
              return {
                ...reg,
                totalPaid,
                sharesOwned,
                sharesRemaining: reg.quantity - sharesOwned,
                fullyPaid: totalPaid >= Number(reg.totalAmount),
              };
            }
            return reg;
          }),
        }),
      ) ?? [];

    return {
      ...safeUser,
      // An expired change is shown as none.
      pendingEmail: activePendingEmail(user),
      shareholders: shareholdersWithComputed,
      // Same rows as minorShareholders without the computed registration fields. The
      // ...safeUser spread above carries the raw rows; replace them with member output.
      registeredShareholders: safeUser.registeredShareholders?.map(toMemberShareholder),
      minorShareholders: minorShareholdersWithComputed,
      emailVerified,
      hasPassword: !!passwordHash,
      // Shared demo login: the web app disables the credential settings it cannot change.
      isDemo: isDemoAccountEmail(user.email),
      googleLinked: !!user.googleId,
      appleLinked: !!user.appleId,
      adminCoops,
      shareholderCoops: user.shareholders.map((s) => {
        const { channels, ...rest } = s.coop as typeof s.coop & {
          channels?: { logoUrl: string | null }[];
        };
        return {
          ...rest,
          logoUrl: channels?.[0]?.logoUrl ?? null,
          hasChargeCards:
            ((s as typeof s & { _count?: { chargeCards: number } })._count?.chargeCards ?? 0) > 0,
        };
      }),
    };
  }

  async updateProfile(userId: string, data: { name?: string; preferredLanguage?: string }) {
    return this.usersService.updatePreferences(userId, data);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ip?: string,
    userAgent?: string,
    scope: HostSessionScope | null = null,
  ) {
    // A coop-host session never changes account credentials: a password set here would
    // open an unscoped platform login (CD-6). JwtStrategy refuses the route already.
    if (scope) throw accountChangeOnPlatformOnly();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.passwordHash) {
      const isValid = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!isValid) {
        throw new BadRequestException('Current password is incorrect');
      }
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);

    // Ends every session, the caller's included, before the password write so
    // a failed write fails closed. Then opens a new session for the caller so
    // the browser that changed the password stays signed in.
    await this.tokenService.revokeAllSessions(userId);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordResetToken: null,
        passwordResetExpires: null,
      },
    });
    // The new session keeps the host scope of the session that changed the password.
    const session = await this.tokenService.issueJwtForUser(user, true, undefined, scope);

    await this.auditService.log({
      entity: 'User',
      entityId: userId,
      action: 'UPDATE',
      changes: [{ field: 'passwordHash', oldValue: '***', newValue: '***' }],
      actorId: userId,
      ipAddress: ip,
      userAgent,
    });

    return {
      message: 'Password changed successfully',
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    };
  }

  // ============================================================================
  // MFA / TOTP
  // ============================================================================

  async mfaVerify(
    mfaToken: string,
    code?: string,
    recoveryCode?: string,
    ip?: string,
    userAgent?: string,
    scope: HostSessionScope | null = null,
  ) {
    let payload: { sub: string; type: string; scopeCoopId?: string; scopeHost?: string };
    try {
      payload = this.jwtService.verify(mfaToken);
    } catch {
      throw new UnauthorizedException('Invalid or expired MFA token');
    }

    if (payload.type !== 'mfa-pending') {
      throw new UnauthorizedException('Invalid token type');
    }
    // An MFA step finishes on the host (scope) where the first factor was given.
    if (!sameScope(scopeFromClaims(payload), scope)) {
      throw new UnauthorizedException('Invalid or expired MFA token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        coopAdminOf: {
          select: {
            coopId: true,
            permissionOverrides: true,
            roles: { select: { role: { select: { permissions: true } } } },
          },
        },
      },
    });
    if (!user || !user.mfaEnabled || !user.mfaSecret) {
      throw new UnauthorizedException('MFA not configured');
    }

    if (recoveryCode) {
      // Recovery code flow
      const hashedInput = hashRecoveryCode(recoveryCode);
      const idx = user.mfaRecoveryCodes.indexOf(hashedInput);
      if (idx === -1) {
        await this.auditService.log({
          entity: 'Auth',
          entityId: user.id,
          action: 'MFA_VERIFY_FAILED',
          changes: [{ field: 'method', oldValue: null, newValue: 'recovery-code' }],
          actorId: user.id,
          ipAddress: ip,
          userAgent,
        });
        throw new BadRequestException('Invalid recovery code');
      }
      // Remove used recovery code
      const updatedCodes = [...user.mfaRecoveryCodes];
      updatedCodes.splice(idx, 1);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { mfaRecoveryCodes: updatedCodes },
      });
    } else if (code) {
      // TOTP code flow
      const secret = decryptMfaSecret(user.mfaSecret);
      const totp = new OTPAuth.TOTP({
        issuer: 'OpenCoop',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret: OTPAuth.Secret.fromBase32(secret),
      });

      const delta = totp.validate({ token: code, window: 1 });
      if (delta === null) {
        await this.auditService.log({
          entity: 'Auth',
          entityId: user.id,
          action: 'MFA_VERIFY_FAILED',
          changes: [{ field: 'method', oldValue: null, newValue: 'totp' }],
          actorId: user.id,
          ipAddress: ip,
          userAgent,
        });
        throw new BadRequestException('Invalid verification code');
      }
    } else {
      throw new BadRequestException('Provide either code or recoveryCode');
    }

    await this.auditService.log({
      entity: 'Auth',
      entityId: user.id,
      action: 'MFA_VERIFY',
      changes: [
        { field: 'method', oldValue: null, newValue: recoveryCode ? 'recovery-code' : 'totp' },
      ],
      actorId: user.id,
      ipAddress: ip,
      userAgent,
    });

    // Issue full JWT with permissions and refresh token (mfaAlreadyVerified = true skips the MFA gate)
    return this.tokenService.issueJwtForUser(user, true, undefined, scope);
  }

  // ============================================================================
  // MINOR TO ADULT UPGRADE
  // ============================================================================

  async validateUpgradeToken(token: string) {
    const upgradeToken = await this.prisma.shareholderEmancipationToken.findFirst({
      where: { token, reason: 'MINOR_COMING_OF_AGE' },
      include: {
        shareholder: {
          include: {
            coop: {
              select: {
                id: true,
                name: true,
                slug: true,
                channels: {
                  where: { isDefault: true },
                  select: { logoUrl: true },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });

    if (!upgradeToken) {
      throw new NotFoundException('Invalid upgrade token');
    }

    if (upgradeToken.usedAt) {
      throw new BadRequestException('This upgrade token has already been used');
    }

    if (upgradeToken.expiresAt < new Date()) {
      throw new BadRequestException('This upgrade token has expired');
    }

    if (upgradeToken.shareholder.type !== 'MINOR') {
      throw new BadRequestException('This shareholder is not a minor');
    }

    const { channels, ...coopRest } = upgradeToken.shareholder.coop;
    return {
      valid: true,
      shareholder: {
        id: upgradeToken.shareholder.id,
        firstName: upgradeToken.shareholder.firstName,
        lastName: upgradeToken.shareholder.lastName,
        coop: { ...coopRest, logoUrl: channels[0]?.logoUrl ?? null },
      },
    };
  }

  async upgradeMinorToAdult(upgradeDto: UpgradeToAdultDto, scope: HostSessionScope | null = null) {
    // Validate the token first
    const upgradeToken = await this.prisma.shareholderEmancipationToken.findFirst({
      where: { token: upgradeDto.token, reason: 'MINOR_COMING_OF_AGE' },
      include: {
        shareholder: true,
      },
    });

    if (!upgradeToken) {
      throw new NotFoundException('Invalid upgrade token');
    }

    if (upgradeToken.usedAt) {
      throw new BadRequestException('This upgrade token has already been used');
    }

    if (upgradeToken.expiresAt < new Date()) {
      throw new BadRequestException('This upgrade token has expired');
    }

    if (upgradeToken.shareholder.type !== 'MINOR') {
      throw new BadRequestException('This shareholder is not a minor');
    }

    // Check if email is already in use
    const existingUser = await this.prisma.user.findUnique({
      where: { email: upgradeDto.email.toLowerCase() },
    });

    if (existingUser) {
      throw new ConflictException('This email is already registered');
    }

    // Check if email is already used by another shareholder in same coop
    const existingShareholder = await this.prisma.shareholder.findFirst({
      where: {
        coopId: upgradeToken.shareholder.coopId,
        email: upgradeDto.email.toLowerCase(),
        id: { not: upgradeToken.shareholder.id },
      },
    });

    if (existingShareholder) {
      throw new ConflictException(
        'This email is already used by another shareholder in this cooperative',
      );
    }

    const passwordHash = await bcrypt.hash(upgradeDto.password, 12);

    // Create user and update shareholder in a transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Create the user account
      const user = await tx.user.create({
        data: {
          email: upgradeDto.email.toLowerCase(),
          passwordHash,
          preferredLanguage: upgradeDto.preferredLanguage || 'nl',
          // The token went to the guardian; it says nothing about the address typed here.
          emailVerified: null,
        },
      });

      // Update the shareholder record
      await tx.shareholder.update({
        where: { id: upgradeToken.shareholderId },
        data: {
          type: 'INDIVIDUAL',
          email: upgradeDto.email.toLowerCase(),
          userId: user.id,
          registeredByUserId: null, // Remove link to parent
        },
      });

      // Mark the token as used
      await tx.shareholderEmancipationToken.update({
        where: { id: upgradeToken.id },
        data: { usedAt: new Date() },
      });

      return user;
    });

    await this.sendFirstVerificationEmail(result.id);

    const tokenResult = await this.tokenService.issueJwtForUser(
      {
        ...result,
        coopAdminOf: [],
      },
      false,
      undefined,
      scope,
    );

    return {
      ...tokenResult,
      message: 'Account created successfully. You can now manage your shares.',
    };
  }

  // Generate upgrade token for a minor (called by cron job)
  async generateUpgradeToken(shareholderId: string): Promise<string> {
    const shareholder = await this.prisma.shareholder.findUnique({
      where: { id: shareholderId },
    });

    if (!shareholder || shareholder.type !== 'MINOR') {
      throw new BadRequestException('Shareholder is not a minor');
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 90); // Token valid for 90 days

    // Upsert to handle case where token already exists
    await this.prisma.shareholderEmancipationToken.upsert({
      where: { shareholderId },
      create: {
        token,
        shareholderId,
        reason: 'MINOR_COMING_OF_AGE',
        expiresAt,
      },
      update: {
        token,
        reason: 'MINOR_COMING_OF_AGE',
        expiresAt,
        usedAt: null,
        parentNotifiedAt: null,
        reminderSentAt: null,
      },
    });

    return token;
  }

  // ============================================================================
  // WAITLIST
  // ============================================================================

  async joinWaitlist(waitlistDto: WaitlistDto) {
    await this.prisma.waitlistEntry.upsert({
      where: { email: waitlistDto.email.toLowerCase() },
      create: {
        email: waitlistDto.email.toLowerCase(),
        plan: waitlistDto.plan,
      },
      update: {},
    });

    // Send confirmation email to user (don't block or fail the signup)
    this.authEmail
      .sendWaitlistConfirmationEmail(waitlistDto.email.toLowerCase(), waitlistDto.locale)
      .catch((err) => {
        console.error('Failed to send waitlist confirmation email:', err.message);
      });

    // Notify team
    this.emailService
      .sendPlatformEmail({
        to: 'hello@opencoop.be',
        subject: `Waitlist signup: ${waitlistDto.email}`,
        templateKey: 'waitlist-notification',
        text: `New waitlist signup:\n\nEmail: ${waitlistDto.email}\nPlan: ${waitlistDto.plan || 'Not specified'}`,
      })
      .catch((err) => {
        console.error('Failed to send waitlist notification:', err.message);
      });

    return { message: 'Successfully joined the waitlist' };
  }

  /** For an account made from a claim token. A mail failure keeps the account; resend works. */
  async sendFirstVerificationEmail(userId: string): Promise<void> {
    await this.resendVerificationEmail(userId).catch((err) =>
      console.error('Failed to send verification email:', err.message),
    );
  }

  async resendVerificationEmail(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (user.emailVerified) {
      return { message: 'Email already verified' };
    }

    // The outstanding token belongs to a pending login email change and was
    // mailed to the new address. A fresh token for the current address would
    // overwrite it and let this address confirm the new one without proof.
    // A reset link has its own token, so it can prove the current address meanwhile.
    const pendingMessage = { message: 'A login email change is pending' };
    if (activePendingEmail(user)) {
      await this.forgotPassword({ email: user.email });
      return pendingMessage;
    }
    const now = new Date();
    if (user.pendingEmail) {
      // Expired change: drop exactly that one. A newer request keeps its state.
      await this.prisma.user.updateMany({
        where: {
          id: userId,
          pendingEmail: user.pendingEmail,
          emailVerifyExpires: { lte: now },
        },
        data: CLEAR_PENDING_EMAIL,
      });
    }

    const emailVerifyToken = randomBytes(32).toString('hex');

    // Write the token only while no change is pending and the address is
    // still unverified. A change requested since the read above wins: no
    // token for the current address replaces it, and no mail goes out.
    const claimed = await this.prisma.user.updateMany({
      where: { id: userId, pendingEmail: null, emailVerified: null },
      data: {
        emailVerifyToken: hashToken(emailVerifyToken),
        emailVerifyExpires: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      },
    });
    if (claimed.count !== 1) {
      return pendingMessage;
    }

    await this.authEmail.sendVerificationEmail(
      user.email,
      emailVerifyToken,
      user.preferredLanguage,
    );

    return { message: 'Verification email sent' };
  }

  private async linkOrphanShareholders(userId: string, email: string): Promise<void> {
    await this.prisma.shareholder.updateMany({
      where: { email: { equals: email, mode: 'insensitive' }, userId: null },
      data: { userId },
    });
  }
}
