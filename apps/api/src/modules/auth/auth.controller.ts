import {
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
  Put,
  Body,
  Get,
  Header,
  Query,
  UseGuards,
  UseFilters,
  Delete,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { MfaService } from './mfa.service';
import { OAuthService } from './oauth.service';
import { MagicLinkService } from './magic-link.service';
import { EmancipationService } from './emancipation.service';
import { EmancipateDto } from './dto/emancipate.dto';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { OnboardingDto } from './dto/onboarding.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ValidateUpgradeTokenDto, UpgradeToAdultDto } from './dto/upgrade-to-adult.dto';
import { RequestMagicLinkDto } from './dto/request-magic-link.dto';
import { VerifyMagicLinkDto } from './dto/verify-magic-link.dto';
import { VerifyMagicLinkCodeDto } from './dto/verify-magic-link-code.dto';
import { MAGIC_LINK_IP_LIMIT, MAGIC_LINK_IP_TTL_MS } from './magic-link.constants';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { WaitlistDto } from './dto/waitlist.dto';
import { MfaEnableDto, MfaVerifyDto, MfaDisableDto } from './dto/mfa.dto';
import {
  WebAuthnRegisterVerifyDto,
  WebAuthnAuthenticateOptionsDto,
  WebAuthnAuthenticateVerifyDto,
  WebAuthnRenameCredentialDto,
} from './dto/webauthn.dto';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, CurrentUserData } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { DemoAccountGuard } from '../../common/guards/demo-account.guard';
import { WebAuthnService } from './webauthn.service';
import { requestHostHeader } from '../hosts/request-host.service';
import {
  assertNoPlatformRole,
  HostSessionScope,
  HostSessionScopeService,
  accountChangeOnPlatformOnly,
  onboardingOnPlatformOnly,
  scopeFromClaims,
} from './host-session-scope';
import { GoogleAuthGuard } from './guards/google-auth.guard';
import { AppleAuthGuard } from './guards/apple-auth.guard';
import { OAuthCallbackExceptionFilter } from './filters/oauth-callback.filter';
import { verifiedRelayState } from './guards/oauth-relay.guard-helper';
import {
  OAuthProvider,
  OAuthRelayError,
  OAuthRelayService,
  RelayState,
} from './oauth-relay.service';
import { OAuthRelayExchangeDto } from './dto/oauth-relay-exchange.dto';
import { OAuthRelayTicketDto } from './dto/oauth-relay-ticket.dto';
import { OAuthRelayStartFilter } from './filters/oauth-relay-start.filter';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { AuditService } from '../audit/audit.service';
import { SESSION_ROTATION_REQUEST_HEADER } from './session-lifetime';
import { AppUrlService } from '../../common/urls/app-url.service';

function isSafeRedirectPath(path: string): boolean {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//');
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly tokenService: TokenService,
    private readonly mfaService: MfaService,
    private readonly oauthService: OAuthService,
    private readonly magicLinkService: MagicLinkService,
    private readonly emancipationService: EmancipationService,
    private readonly webAuthnService: WebAuthnService,
    private readonly coopAdminsService: CoopAdminsService,
    private readonly auditService: AuditService,
    private readonly urls: AppUrlService,
    private readonly hostScope: HostSessionScopeService,
    private readonly oauthRelay: OAuthRelayService,
  ) {}

  /** The request's host scope (CD-6): null on the platform and with the flag off. */
  private scopeOf(req: Request): Promise<HostSessionScope | null> {
    return this.hostScope.forRequestHost(requestHostHeader(req));
  }

  @Public()
  @Post('register')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @ApiOperation({ summary: 'Register a new user' })
  @ApiResponse({ status: 201, description: 'User registered successfully' })
  @ApiResponse({ status: 409, description: 'Email already registered' })
  async register(@Body() registerDto: RegisterDto, @Req() req: Request) {
    return this.authService.register(
      registerDto,
      req.ip,
      req.headers['user-agent'],
      await this.scopeOf(req),
    );
  }

  @Public()
  @Post('onboarding')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @ApiOperation({ summary: 'Register user and create a new cooperative' })
  @ApiResponse({ status: 201, description: 'User and cooperative created successfully' })
  @ApiResponse({ status: 409, description: 'Email or slug already in use' })
  @ApiResponse({ status: 403, description: 'Called on a coop host; sign up on the platform host' })
  async onboard(@Body() onboardingDto: OnboardingDto, @Req() req: Request) {
    // A coop host may not mint an unscoped session, and the new coop's own scope would not
    // be valid on this host. Refuse before anything is read or written (#367).
    if (await this.scopeOf(req)) throw onboardingOnPlatformOnly();
    return this.authService.onboard(onboardingDto, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Post('login')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(@Body() loginDto: LoginDto, @Req() req: Request) {
    return this.authService.login(
      loginDto,
      req.ip,
      req.headers['user-agent'],
      await this.scopeOf(req),
    );
  }

  @Public()
  @Post('refresh')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Refresh access token using refresh token' })
  @ApiResponse({ status: 200, description: 'New access token issued' })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refresh(@Body() refreshTokenDto: RefreshTokenDto, @Req() req: Request) {
    const header = req.headers[SESSION_ROTATION_REQUEST_HEADER];
    return this.tokenService.refreshAccessToken(refreshTokenDto.refreshToken, {
      rotate: header === '1',
      scope: await this.scopeOf(req),
    });
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Logout and revoke all sessions (refresh and access tokens)' })
  @ApiResponse({ status: 200, description: 'Logged out successfully' })
  async logout(@CurrentUser() user: CurrentUserData) {
    await this.tokenService.revokeAllSessions(user.id);
    return { message: 'Logged out successfully' };
  }

  @Public()
  @Post('forgot-password')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @ApiOperation({ summary: 'Request password reset email' })
  @ApiResponse({ status: 200, description: 'Reset email sent if account exists' })
  async forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
    return this.authService.forgotPassword(forgotPasswordDto);
  }

  @Public()
  @Post('reset-password')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Reset password with token' })
  @ApiResponse({ status: 200, description: 'Password reset successful' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto, @Req() req: Request) {
    return this.authService.resetPassword(resetPasswordDto, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Get('verify-email')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Verify email address' })
  @ApiResponse({ status: 200, description: 'Email verified' })
  @ApiResponse({ status: 400, description: 'Invalid token' })
  async verifyEmail(@Query('token') token: string) {
    return this.authService.verifyEmail(token);
  }

  @UseGuards(JwtAuthGuard)
  @Post('resend-verification')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Resend email verification' })
  @ApiResponse({ status: 200, description: 'Verification email sent' })
  async resendVerification(@CurrentUser() user: CurrentUserData) {
    return this.authService.resendVerificationEmail(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current user profile' })
  @ApiResponse({ status: 200, description: 'User profile' })
  async getProfile(@CurrentUser() user: CurrentUserData) {
    if (user.verificationRequired) return { emailVerified: false, email: user.email };
    // A host-scoped session sees only its coop's memberships (CD-6).
    return this.authService.getProfile(user.id, user.scopeCoopId);
  }

  @UseGuards(JwtAuthGuard)
  @Put('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update current user preferences' })
  @ApiResponse({ status: 200, description: 'User preferences updated' })
  async updateProfile(@CurrentUser() user: CurrentUserData, @Body() body: UpdateProfileDto) {
    return this.authService.updateProfile(user.id, body);
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('change-password')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change current user password' })
  @ApiResponse({ status: 200, description: 'Password changed' })
  @ApiResponse({ status: 400, description: 'Current password incorrect' })
  async changePassword(
    @CurrentUser() user: CurrentUserData,
    @Body() changePasswordDto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.changePassword(
      user.id,
      changePasswordDto.currentPassword,
      changePasswordDto.newPassword,
      req.ip,
      req.headers['user-agent'],
      scopeFromClaims(user),
    );
  }

  @Public()
  @Get('validate-upgrade-token')
  @ApiOperation({ summary: 'Validate a minor-to-adult upgrade token' })
  @ApiResponse({ status: 200, description: 'Token is valid, returns shareholder info' })
  @ApiResponse({ status: 400, description: 'Token is invalid, expired, or already used' })
  @ApiResponse({ status: 404, description: 'Token not found' })
  async validateUpgradeToken(@Query('token') token: string) {
    return this.authService.validateUpgradeToken(token);
  }

  @Public()
  @Post('upgrade-to-adult')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Convert minor shareholder to adult with new account' })
  @ApiResponse({ status: 201, description: 'Account created, shareholder upgraded' })
  @ApiResponse({ status: 400, description: 'Invalid token or validation error' })
  @ApiResponse({ status: 409, description: 'Email already in use' })
  async upgradeToAdult(@Body() upgradeDto: UpgradeToAdultDto, @Req() req: Request) {
    return this.authService.upgradeMinorToAdult(upgradeDto, await this.scopeOf(req));
  }

  @Public()
  @Post('emancipate')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({
    summary:
      'Claim shareholder account via emancipation token (household split or minor turning 18)',
  })
  @ApiResponse({ status: 201, description: 'Account claimed, user logged in' })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  @ApiResponse({ status: 409, description: 'Email already in use' })
  async emancipate(@Body() dto: EmancipateDto, @Req() req: Request) {
    const scope = await this.scopeOf(req);
    const { user } = await this.emancipationService.consumeEmancipation(dto);
    await this.authService.sendFirstVerificationEmail(user.id);
    return this.authService.issueJwtForUserPublic({ ...user, coopAdminOf: [] }, scope);
  }

  @Public()
  @Post('magic-link/request')
  @Throttle({ default: { ttl: MAGIC_LINK_IP_TTL_MS, limit: MAGIC_LINK_IP_LIMIT } })
  @ApiOperation({ summary: 'Request a magic link login email with a one-time code' })
  @ApiResponse({ status: 200, description: 'If an account exists, a login link has been sent' })
  async requestMagicLink(@Body() requestMagicLinkDto: RequestMagicLinkDto) {
    return this.magicLinkService.requestMagicLink(requestMagicLinkDto);
  }

  @Public()
  @Post('magic-link/verify')
  @ApiOperation({ summary: 'Verify magic link token and login (confirm button only)' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 400, description: 'Invalid, expired, or already used token' })
  async verifyMagicLink(@Body() verifyMagicLinkDto: VerifyMagicLinkDto, @Req() req: Request) {
    return this.magicLinkService.verifyMagicLink(
      verifyMagicLinkDto,
      req.ip,
      req.headers['user-agent'],
      await this.scopeOf(req),
    );
  }

  @Public()
  @Post('magic-link/code')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Sign in with the one-time code from the magic-link email' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 400, description: 'Invalid, expired, used, or locked code' })
  async verifyMagicLinkCode(@Body() dto: VerifyMagicLinkCodeDto, @Req() req: Request) {
    return this.magicLinkService.verifyMagicLinkCode(
      dto,
      req.ip,
      req.headers['user-agent'],
      await this.scopeOf(req),
    );
  }

  // ============================================================================
  // MFA / TOTP
  // ============================================================================

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('mfa/setup')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate TOTP secret and QR code for MFA setup' })
  @ApiResponse({ status: 200, description: 'QR code and secret returned' })
  async mfaSetup(@CurrentUser() user: CurrentUserData) {
    return this.mfaService.mfaSetup(user.id);
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('mfa/enable')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Verify TOTP code and enable MFA' })
  @ApiResponse({ status: 200, description: 'MFA enabled, recovery codes returned' })
  async mfaEnable(@CurrentUser() user: CurrentUserData, @Body() dto: MfaEnableDto) {
    return this.mfaService.mfaEnable(user.id, dto.code);
  }

  @Public()
  @Post('mfa/verify')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Verify TOTP or recovery code during login' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  async mfaVerify(@Body() dto: MfaVerifyDto, @Req() req: Request) {
    return this.authService.mfaVerify(
      dto.mfaToken,
      dto.code,
      dto.recoveryCode,
      req.ip,
      req.headers['user-agent'],
      await this.scopeOf(req),
    );
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('mfa/disable')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Disable MFA (requires password confirmation)' })
  @ApiResponse({ status: 200, description: 'MFA disabled' })
  async mfaDisable(@CurrentUser() user: CurrentUserData, @Body() dto: MfaDisableDto) {
    return this.mfaService.mfaDisable(user.id, dto.password);
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('mfa/recovery-codes')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Regenerate MFA recovery codes' })
  @ApiResponse({ status: 200, description: 'New recovery codes returned' })
  async mfaRegenerateRecoveryCodes(@CurrentUser() user: CurrentUserData) {
    return this.mfaService.mfaRegenerateRecoveryCodes(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('mfa/status')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get MFA status' })
  @ApiResponse({ status: 200, description: 'MFA status returned' })
  async mfaStatus(@CurrentUser() user: CurrentUserData) {
    return this.mfaService.mfaStatus(user.id);
  }

  // ============================================================================
  // WEBAUTHN / PASSKEYS
  // ============================================================================

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('webauthn/register-options')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate WebAuthn registration options' })
  async webauthnRegisterOptions(@CurrentUser() user: CurrentUserData, @Req() req: Request) {
    return this.webAuthnService.generateRegistrationOptions(user.id, requestHostHeader(req));
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Post('webauthn/register-verify')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Verify WebAuthn registration response' })
  async webauthnRegisterVerify(
    @CurrentUser() user: CurrentUserData,
    @Body() body: WebAuthnRegisterVerifyDto,
    @Req() req: Request,
  ) {
    return this.webAuthnService.verifyRegistration(
      user.id,
      body.response as any,
      body.friendlyName,
      requestHostHeader(req),
    );
  }

  @Public()
  @Post('webauthn/authenticate-options')
  @ApiOperation({ summary: 'Generate WebAuthn authentication options' })
  async webauthnAuthenticateOptions(
    @Body() body: WebAuthnAuthenticateOptionsDto,
    @Req() req: Request,
  ) {
    return this.webAuthnService.generateAuthenticationOptions(body.email, requestHostHeader(req));
  }

  @Public()
  @Post('webauthn/authenticate-verify')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Verify WebAuthn authentication response' })
  async webauthnAuthenticateVerify(
    @Body() body: WebAuthnAuthenticateVerifyDto,
    @Req() req: Request,
  ) {
    const user = await this.webAuthnService.verifyAuthentication(
      body.response as any,
      requestHostHeader(req),
    );
    await this.auditService.log({
      entity: 'Auth',
      entityId: user.id,
      action: 'LOGIN',
      changes: [{ field: 'method', oldValue: null, newValue: 'passkey' }],
      actorId: user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return this.authService.issueJwtForUserPublic(user, await this.scopeOf(req));
  }

  @UseGuards(JwtAuthGuard)
  @Get('webauthn/credentials')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List registered passkeys' })
  async webauthnListCredentials(@CurrentUser() user: CurrentUserData) {
    return this.webAuthnService.listCredentials(user.id);
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Delete('webauthn/credentials/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a registered passkey' })
  async webauthnDeleteCredential(
    @CurrentUser() user: CurrentUserData,
    @Param('id') credentialId: string,
  ) {
    return this.webAuthnService.deleteCredential(user.id, credentialId);
  }

  @UseGuards(JwtAuthGuard, DemoAccountGuard)
  @Put('webauthn/credentials/:id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Rename a passkey' })
  async webauthnRenameCredential(
    @CurrentUser() user: CurrentUserData,
    @Param('id') credentialId: string,
    @Body() body: WebAuthnRenameCredentialDto,
  ) {
    return this.webAuthnService.renameCredential(user.id, credentialId, body.friendlyName);
  }

  // ============================================================================
  // GOOGLE OAUTH
  // ============================================================================

  @Public()
  @Get('google')
  @UseGuards(GoogleAuthGuard)
  @UseFilters(OAuthRelayStartFilter)
  @ApiOperation({ summary: 'Initiate Google OAuth login' })
  async googleLogin() {
    // Guard redirects to Google
  }

  @Public()
  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  @UseFilters(OAuthCallbackExceptionFilter)
  @ApiOperation({ summary: 'Google OAuth callback' })
  async googleCallback(@Req() req: any, @Res() res: any) {
    const relayed = verifiedRelayState(req);
    if (relayed) return this.finishRelayedLogin('google', relayed, req, res);

    const frontendUrl = this.urls.platformBaseUrl();

    // Check for prefill mode via state parameter
    try {
      if (req.query.state) {
        const state = JSON.parse(req.query.state);
        if (state.mode === 'prefill' && state.redirect && isSafeRedirectPath(state.redirect)) {
          const { email, name } = req.user;
          const [firstName, ...rest] = (name || '').split(' ');
          const lastName = rest.join(' ');
          const params = new URLSearchParams({
            prefill: '1',
            ...(email && { email }),
            ...(firstName && { firstName }),
            ...(lastName && { lastName }),
          });
          return res.redirect(`${frontendUrl}${state.redirect}?${params.toString()}`);
        }
      }
    } catch {
      // Invalid state — fall through to normal login
    }

    const { googleId, email, name } = req.user;
    const result = await this.oauthService.handleOAuthLogin(
      'google',
      {
        providerId: googleId,
        email,
        name,
      },
      req.ip,
      req.headers['user-agent'],
    );

    if ('requiresMfa' in result && result.requiresMfa) {
      return res.redirect(`${frontendUrl}/oauth-callback?mfaToken=${result.mfaToken}`);
    }

    const tokenData = encodeURIComponent(JSON.stringify(result));
    return res.redirect(`${frontendUrl}/oauth-callback?data=${tokenData}`);
  }

  // ============================================================================
  // APPLE OAUTH
  // ============================================================================

  @Public()
  @Get('apple')
  @UseGuards(AppleAuthGuard)
  @UseFilters(OAuthCallbackExceptionFilter)
  @ApiOperation({ summary: 'Initiate Apple OAuth login' })
  async appleLogin() {
    // Guard redirects to Apple
  }

  @Public()
  @Post('apple/callback')
  @UseGuards(AppleAuthGuard)
  @UseFilters(OAuthCallbackExceptionFilter)
  @ApiOperation({ summary: 'Apple OAuth callback (POST)' })
  async appleCallback(@Req() req: any, @Res() res: any) {
    const relayed = verifiedRelayState(req);
    if (relayed) return this.finishRelayedLogin('apple', relayed, req, res);

    const frontendUrl = this.urls.platformBaseUrl();

    // Check for prefill mode via state parameter (Apple sends state in POST body)
    try {
      const rawState = req.body?.state || req.query?.state;
      if (rawState) {
        const state = JSON.parse(rawState);
        if (state.mode === 'prefill' && state.redirect && isSafeRedirectPath(state.redirect)) {
          const { email, firstName, lastName } = req.user;
          const params = new URLSearchParams({
            prefill: '1',
            ...(email && { email }),
            ...(firstName && { firstName }),
            ...(lastName && { lastName }),
          });
          return res.redirect(`${frontendUrl}${state.redirect}?${params.toString()}`);
        }
      }
    } catch {
      // Invalid state — fall through to normal login
    }

    const { appleId, email, name } = req.user;
    const result = await this.oauthService.handleOAuthLogin(
      'apple',
      {
        providerId: appleId,
        email,
        name,
      },
      req.ip,
      req.headers['user-agent'],
    );

    if ('requiresMfa' in result && result.requiresMfa) {
      return res.redirect(`${frontendUrl}/oauth-callback?mfaToken=${result.mfaToken}`);
    }

    const tokenData = encodeURIComponent(JSON.stringify(result));
    return res.redirect(`${frontendUrl}/oauth-callback?data=${tokenData}`);
  }

  // ============================================================================
  // OAUTH RELAY FOR COOP HOSTS (CD-7, #329)
  // ============================================================================

  /**
   * Exchanges the one-time code from a relayed OAuth login for the session, on the coop
   * host the login started on. 404 while CUSTOM_DOMAINS_ENABLED is off. Every refusal is
   * the same 400, so the response does not say which check failed.
   */
  @Public()
  @Post('oauth/relay/exchange')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Redeem a one-time OAuth relay code on a coop host' })
  async oauthRelayExchange(@Body() body: OAuthRelayExchangeDto, @Req() req: any) {
    const redeemed = await this.relayCall('Invalid or expired login code', req, () =>
      this.oauthRelay.redeemCode(body.code, body.verifier, req.headers?.host),
    );
    // The session is scoped to this request's host (CD-6). That scope must be the exact
    // host and coop the code was minted for.
    const scope = await this.scopeOf(req);
    if (!scope || scope.coopId !== redeemed.coopId || scope.host !== redeemed.host) {
      throw new BadRequestException('Invalid or expired login code');
    }
    return this.oauthService.issueRelaySession(redeemed, {
      coopId: scope.coopId,
      host: scope.host,
    });
  }

  /** Platform host: what the confirmation page shows. Does not use the ticket up. */
  @Public()
  @Post('oauth/relay/ticket')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @ApiOperation({ summary: 'Describe a pending OAuth relay confirmation (platform host)' })
  async oauthRelayTicket(@Body() body: OAuthRelayTicketDto, @Req() req: any) {
    return this.relayCall('Invalid or expired login', req, () =>
      this.oauthRelay.describeTicket(body.ticket, req.headers?.host),
    );
  }

  /**
   * Platform host: the user confirmed "Continue to <coop host> as <email>". Uses the
   * ticket up, logs the user in (find, link or create, as the platform flow does), mints
   * the one-time code and returns the coop host URL. A prefill login returns its path on
   * the coop host with the provider's name and email instead, and logs nobody in.
   */
  @Public()
  @Post('oauth/relay/confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Confirm a relayed OAuth login (platform host)' })
  async oauthRelayConfirm(@Body() body: OAuthRelayTicketDto, @Req() req: any) {
    const ticket = await this.relayCall('Invalid or expired login', req, () =>
      this.oauthRelay.takeTicket(body.ticket, req.headers?.host, { checkHost: true }),
    );
    const { profile } = ticket;
    if (ticket.prefill) {
      let { firstName, lastName } = profile;
      if (!firstName && !lastName && profile.name) {
        const [first, ...rest] = profile.name.split(' ');
        firstName = first;
        lastName = rest.join(' ');
      }
      return {
        redirectUrl: this.oauthRelay.prefillUrl(ticket, ticket.prefill, {
          prefill: '1',
          ...(profile.email && { email: profile.email }),
          ...(firstName && { firstName }),
          ...(lastName && { lastName }),
        }),
      };
    }
    // The session this login ends in is scoped to the coop host (CD-6). Refuse a platform
    // role here, before any account is created or linked, so the user learns it on the
    // platform host instead of after the redirect.
    const existing = await this.oauthService.findOAuthUserRole(ticket.provider, {
      providerId: profile.providerId,
      email: profile.email!,
    });
    if (existing) {
      assertNoPlatformRole(existing, { coopId: ticket.coopId, host: ticket.host });
    }
    const user = await this.oauthService.resolveOAuthUser(
      ticket.provider,
      // mintTicket refuses a profile without an email, so this is always set.
      { providerId: profile.providerId, email: profile.email!, name: profile.name },
      req.ip,
      req.headers['user-agent'],
    );
    const code = await this.oauthRelay.mintCode(ticket, user.id);
    return {
      redirectUrl: this.oauthRelay.hostUrl(
        ticket,
        `/oauth-callback?relay=${encodeURIComponent(code)}`,
      ),
    };
  }

  /** Platform host: the user cancelled. Uses the ticket up; nothing else happens. */
  @Public()
  @Post('oauth/relay/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Cancel a relayed OAuth login (platform host)' })
  async oauthRelayCancel(@Body() body: OAuthRelayTicketDto, @Req() req: any): Promise<void> {
    await this.relayCall('Invalid or expired login', req, () =>
      this.oauthRelay.takeTicket(body.ticket, req.headers?.host, { checkHost: false }),
    );
  }

  /**
   * Shared refusal handling for the relay endpoints: 404 while the flag is off, one
   * generic 400 for every other relay refusal. A JSON body is required, so a cross-site
   * HTML form cannot reach these routes.
   */
  private async relayCall<T>(message: string, req: any, call: () => Promise<T>): Promise<T> {
    if (!this.oauthRelay.isEnabled()) throw new NotFoundException();
    const contentType = String(req.headers?.['content-type'] ?? '');
    if (!contentType.toLowerCase().startsWith('application/json')) {
      throw new BadRequestException(message);
    }
    try {
      return await call();
    } catch (err) {
      if (err instanceof OAuthRelayError) {
        if (err.reason === 'disabled') throw new NotFoundException();
        throw new BadRequestException(message);
      }
      throw err;
    }
  }

  /**
   * Second half of a relayed login: the state passed every check in the guard. Nothing
   * goes to the coop host yet. The provider profile is parked behind a single-use ticket
   * and the browser goes to the confirmation page on the platform host.
   */
  private async finishRelayedLogin(provider: OAuthProvider, state: RelayState, req: any, res: any) {
    const providerId = provider === 'google' ? req.user.googleId : req.user.appleId;
    let ticket: string;
    try {
      ticket = await this.oauthRelay.mintTicket(state, {
        providerId,
        email: req.user.email,
        name: req.user.name,
        firstName: req.user.firstName,
        lastName: req.user.lastName,
      });
    } catch (err) {
      // No email from the provider: nothing is stored, and the confirmation page explains it.
      if (err instanceof OAuthRelayError && err.reason === 'missing_email') {
        return res.redirect(this.oauthRelay.confirmErrorUrl('missing_email'));
      }
      throw err;
    }
    return res.redirect(this.oauthRelay.confirmUrl(ticket));
  }

  @Public()
  @Post('waitlist')
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @ApiOperation({ summary: 'Join the waitlist with email' })
  @ApiResponse({ status: 201, description: 'Successfully joined the waitlist' })
  async joinWaitlist(@Body() waitlistDto: WaitlistDto) {
    return this.authService.joinWaitlist(waitlistDto);
  }

  // ==================== ADMIN INVITATIONS ====================

  @Public()
  @Get('invitation/:token')
  @ApiOperation({ summary: 'Get invitation details by token' })
  async getInvitation(@Param('token') token: string) {
    return this.coopAdminsService.getInvitationByToken(token);
  }

  @UseGuards(JwtAuthGuard)
  @Post('accept-invitation')
  @ApiOperation({ summary: 'Accept an admin invitation (requires auth)' })
  async acceptInvitation(@Body('token') token: string, @CurrentUser() user: CurrentUserData) {
    // An invitation can add the user to any coop: platform sessions only (CD-6).
    if (user.scopeCoopId) throw accountChangeOnPlatformOnly();
    return this.coopAdminsService.acceptInvitation(token, user.id);
  }
}
