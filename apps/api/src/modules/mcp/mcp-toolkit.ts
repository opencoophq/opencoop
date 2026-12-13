import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { Prisma } from '@opencoop/database';
import { Decimal } from '@prisma/client/runtime/library';
import { CoopPermissionKey } from '@opencoop/shared';
import { BillingService } from '../billing/billing.service';
import { PLAN_LIMIT_CODE, PlanLimitException } from '../billing/plan-entitlements';
import { CoopPermissionsService, isPermitted } from '../../common/utils/coop-permissions';
import { maskShareholderPII } from '../../common/utils/mask-pii';
import { McpAuthStore } from './mcp-auth.store';

const SECRET_KEYS = new Set(['nationalId', 'giftCode', 'filePath', 'keyHash', 'passwordHash']);
const SHAREHOLDER_TYPES = new Set(['INDIVIDUAL', 'COMPANY', 'MINOR']);
const FLAT_PII_KEYS = new Set([
  'email',
  'shareholderEmail',
  // resend_payment_email returns the address it mailed.
  'sentTo',
  'phone',
  'iban',
  'bic',
  'bankIban',
  'bankBic',
  'counterparty',
  'counterpartyName',
  'counterpartyIban',
  'accountHolder',
  'signedByName',
  'ipAddress',
  'birthDate',
  'address',
  'street',
  'houseNumber',
  'postalCode',
  'city',
]);
const SHAREHOLDER_EXTRA_PII_KEYS = [
  'bankIban',
  'bankBic',
  'birthDate',
  'street',
  'houseNumber',
  'nationalId',
] as const;
const AUDIT_PII_FIELDS = new Set([
  ...FLAT_PII_KEYS,
  'firstName',
  'lastName',
  'companyName',
  'companyId',
  // Free text an admin types (e.g. charge card mark-paid) can name a person.
  'note',
  // Text of an internal shareholder note (audit entity ShareholderNote).
  'body',
]);

const SUBSCRIPTION_REQUIRED_MESSAGE =
  'Your subscription has expired. Please subscribe to continue.';

export interface McpToolContext {
  userId: string;
  coopId: string;
  apiKeyId: string;
  scope: 'READ_ONLY' | 'READ_WRITE';
  canViewPII: boolean;
  canViewVolunteers: boolean;
  audit: {
    userId: string;
    ip: string;
    userAgent: string;
  };
}

/** Context of a platform tool: no coop, and nothing PII-shaped leaves unmasked. */
export interface McpPlatformToolContext {
  userId: string;
  apiKeyId: string;
  scope: 'READ_ONLY' | 'READ_WRITE';
}

interface McpToolOptions<D> {
  /** One permission, or several that must all be granted. SYSTEM_ADMIN bypasses, like PermissionGuard. */
  permission?: CoopPermissionKey | CoopPermissionKey[];
  /** At least one of these must be granted, on top of `permission`. SYSTEM_ADMIN bypasses. */
  anyPermission?: CoopPermissionKey[];
  write?: boolean;
  /**
   * Needs a READ_WRITE key even though the tool only reads (internal shareholder notes:
   * a READ_ONLY key never sees them). Unlike `write`, a read-only subscription passes.
   */
  requireWriteKey?: boolean;
  dto?: ClassConstructor<D>;
  platform?: undefined;
}

/**
 * A platform tool reads across all coops. It needs a platform key (null coopId) whose
 * owner is a live SYSTEM_ADMIN, and it never writes.
 */
interface McpPlatformToolOptions<D> {
  platform: true;
  dto?: ClassConstructor<D>;
}

const PLATFORM_KEY_COOP_TOOL_MESSAGE =
  'This tool needs a coop API key. A platform API key can only call platform tools.';
const PLATFORM_TOOL_COOP_KEY_MESSAGE =
  'This tool needs a platform API key. A coop API key cannot read other coops.';
const PLATFORM_TOOL_OWNER_MESSAGE = 'Platform tools need a key owned by a system admin';

@Injectable()
export class McpToolkit {
  private readonly logger = new Logger(McpToolkit.name);

  constructor(
    private readonly auth: McpAuthStore,
    private readonly coopPermissions: CoopPermissionsService,
    private readonly billingService: BillingService,
  ) {}

  async run<D = undefined, R = unknown>(
    opts: McpPlatformToolOptions<D>,
    input: unknown,
    fn: (ctx: McpPlatformToolContext, dto: D) => Promise<R>,
  ): Promise<Record<string, unknown> | unknown[]>;
  async run<D = undefined, R = unknown>(
    opts: McpToolOptions<D>,
    input: unknown,
    fn: (ctx: McpToolContext, dto: D) => Promise<R>,
  ): Promise<Record<string, unknown> | unknown[]>;
  async run<D, R>(
    opts: McpToolOptions<D> | McpPlatformToolOptions<D>,
    input: unknown,
    fn: (ctx: never, dto: D) => Promise<R>,
  ): Promise<Record<string, unknown> | unknown[]> {
    try {
      // A platform tool always masks: it returns aggregates, never personal data.
      const { context, maskPII } = opts.platform
        ? { context: await this.buildPlatformContext(opts), maskPII: true }
        : await this.buildContext(opts).then((ctx) => ({
            context: ctx,
            maskPII: !ctx.canViewPII,
          }));
      const dto = await this.transformDto(opts.dto, input);
      const result: unknown = await fn(context as never, dto);
      const normalised = this.normalise(result, new WeakSet<object>(), maskPII);
      // Rekog JSON-stringifies arrays and objects once, so bare arrays stay single-encoded.
      if (Array.isArray(normalised) || this.isPlainObject(normalised)) {
        return normalised;
      }
      return { result: normalised };
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private async buildPlatformContext<D>(
    opts: McpPlatformToolOptions<D>,
  ): Promise<McpPlatformToolContext> {
    // The types forbid `write` on a platform tool; refuse it at run time as well.
    if ('write' in opts && opts.write) {
      throw new ForbiddenException('This API key is read-only');
    }
    const userId = this.auth.getUserId();
    if (this.auth.getCoopId() !== null) {
      throw new ForbiddenException(PLATFORM_TOOL_COOP_KEY_MESSAGE);
    }
    // ApiKeysService.validate checks this too; check it again per call, like coop permissions.
    if ((await this.coopPermissions.userRole(userId)) !== 'SYSTEM_ADMIN') {
      throw new ForbiddenException(PLATFORM_TOOL_OWNER_MESSAGE);
    }
    return { userId, apiKeyId: this.auth.getApiKeyId(), scope: this.auth.getScope() };
  }

  private async buildContext<D>(opts: McpToolOptions<D>): Promise<McpToolContext> {
    const userId = this.auth.getUserId();
    const coopId = this.auth.getCoopId();
    const apiKeyId = this.auth.getApiKeyId();
    const scope = this.auth.getScope();
    if (coopId === null) {
      // A platform key is read-only, so a write tool gets the usual read-only answer.
      if ((opts.write || opts.requireWriteKey) && scope !== 'READ_WRITE') {
        throw new ForbiddenException('This API key is read-only');
      }
      throw new ForbiddenException(PLATFORM_KEY_COOP_TOOL_MESSAGE);
    }
    const { permissions, role } = await this.coopPermissions.permissionsWithRole(userId, coopId);

    // PermissionGuard lets SYSTEM_ADMIN through. canViewVolunteers is off on the
    // default Admin role, so this bypass is what keeps that REST exception.
    const required = !opts.permission
      ? []
      : Array.isArray(opts.permission)
        ? opts.permission
        : [opts.permission];
    const anyOf = opts.anyPermission ?? [];
    if (
      role !== 'SYSTEM_ADMIN' &&
      (required.some((key) => !isPermitted(permissions, key)) ||
        (anyOf.length > 0 && !anyOf.some((key) => isPermitted(permissions, key))))
    ) {
      throw new ForbiddenException('Insufficient permissions');
    }
    if ((opts.write || opts.requireWriteKey) && scope !== 'READ_WRITE') {
      throw new ForbiddenException('This API key is read-only');
    }
    if (opts.write && role !== 'SYSTEM_ADMIN' && (await this.billingService.isReadOnly(coopId))) {
      throw new ForbiddenException(SUBSCRIPTION_REQUIRED_MESSAGE);
    }

    return {
      userId,
      coopId,
      apiKeyId,
      scope,
      canViewPII: permissions.canViewPII !== false,
      canViewVolunteers: role === 'SYSTEM_ADMIN' || isPermitted(permissions, 'canViewVolunteers'),
      audit: {
        userId,
        ip: 'mcp',
        userAgent: `mcp-api-key:${apiKeyId}`,
      },
    };
  }

  private async transformDto<D>(
    dtoClass: ClassConstructor<D> | undefined,
    input: unknown,
  ): Promise<D> {
    if (!dtoClass) return undefined as D;

    const dto = plainToInstance(dtoClass, input, {
      enableImplicitConversion: true,
    });
    const errors = await validate(dto as object, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length > 0) {
      throw new BadRequestException(this.flattenValidationErrors(errors).join('; '));
    }
    return dto;
  }

  private flattenValidationErrors(errors: ValidationError[]): string[] {
    const messages: string[] = [];
    for (const error of errors) {
      if (error.constraints) {
        messages.push(...Object.values(error.constraints));
      }
      if (error.children?.length) {
        messages.push(...this.flattenValidationErrors(error.children));
      }
    }
    return messages;
  }

  private normalise(
    value: unknown,
    ancestors: WeakSet<object>,
    maskPII: boolean,
    inCoopRecord = false,
  ): unknown {
    if (Decimal.isDecimal(value)) return Number(value);
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'bigint') {
      const numberValue = Number(value);
      return Number.isSafeInteger(numberValue) ? numberValue : value.toString();
    }
    if (Array.isArray(value)) {
      if (ancestors.has(value)) return '[Circular]';
      ancestors.add(value);
      const result = value.map((item) => this.normalise(item, ancestors, maskPII, inCoopRecord));
      ancestors.delete(value);
      return result;
    }
    if (!this.isPlainObject(value)) return value;
    if (ancestors.has(value)) return '[Circular]';

    ancestors.add(value);
    // A coop record and its subtree (coopAddress, channels) hold the coop's own data,
    // not personal data. A shareholder-like object inside it is still masked.
    const coopSubtree = inCoopRecord || this.isCoopRecord(value);
    const maskHere = maskPII && (!coopSubtree || this.isShareholderLike(value));
    const source = maskHere ? this.maskObjectPII(value) : value;
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      const keepMaskedNationalId =
        maskHere && key === 'nationalId' && (item === '***' || item === null);
      if (!SECRET_KEYS.has(key) || keepMaskedNationalId) {
        result[key] = this.normalise(item, ancestors, maskPII, coopSubtree && !maskHere);
      }
    }
    ancestors.delete(value);
    return result;
  }

  private isCoopRecord(value: Record<string, unknown>): boolean {
    return this.hasOwn(value, 'slug') && !this.isShareholderLike(value);
  }

  private maskObjectPII(value: Record<string, unknown>): Record<string, unknown> {
    const shareholderLike = this.isShareholderLike(value);
    const result = shareholderLike
      ? (maskShareholderPII(value) as Record<string, unknown>)
      : { ...value };

    if (shareholderLike) {
      for (const key of SHAREHOLDER_EXTRA_PII_KEYS) {
        if (this.hasOwn(value, key)) {
          result[key] = value[key] ? '***' : null;
        }
      }
    }

    if (this.isAuditChange(result) && AUDIT_PII_FIELDS.has(result.field)) {
      result.oldValue = '***';
      result.newValue = '***';
    }

    if (
      !shareholderLike &&
      this.hasOwn(result, 'id') &&
      this.hasOwn(result, 'name') &&
      this.hasOwn(result, 'email')
    ) {
      result.name = '***';
    }

    for (const key of FLAT_PII_KEYS) {
      if (this.hasOwn(result, key) && result[key]) {
        result[key] = '***';
      }
    }

    for (const key of ['shareholderName', 'fullName'] as const) {
      if (this.hasOwn(result, key)) {
        result[key] = this.shareholderLabel(result.shareholderId, result.shareholderNumber);
      }
    }

    if (this.hasOwn(result, 'beneficiaryName')) {
      result.beneficiaryName = this.hasOwn(result, 'shareholderId')
        ? this.shareholderLabel(result.shareholderId, result.shareholderNumber)
        : '***';
    }

    if (this.hasOwn(result, 'recipientEmail') && result.recipientEmail) {
      result.recipientEmail = '***';
    }
    if (this.hasOwn(result, 'to') && this.isEmailAddress(result.to)) {
      result.to = '***';
    }

    return result;
  }

  private isShareholderLike(value: Record<string, unknown>): boolean {
    if (
      this.hasOwn(value, 'firstName') ||
      this.hasOwn(value, 'lastName') ||
      // A row that points to a shareholder by id (a charge card) is not the
      // shareholder itself; its shareholderName and shareholderEmail are masked
      // as flat keys instead.
      (this.hasOwn(value, 'shareholderNumber') && !this.hasOwn(value, 'shareholderId')) ||
      this.isReferralShareholderProjection(value)
    ) {
      return true;
    }

    return (
      typeof value.type === 'string' &&
      SHAREHOLDER_TYPES.has(value.type) &&
      (this.hasOwn(value, 'email') || this.hasOwn(value, 'companyName'))
    );
  }

  private isReferralShareholderProjection(value: Record<string, unknown>): boolean {
    return (
      typeof value.id === 'string' &&
      this.hasOwn(value, 'name') &&
      this.hasOwn(value, 'referralCode')
    );
  }

  private isAuditChange(
    value: Record<string, unknown>,
  ): value is Record<string, unknown> & { field: string } {
    return (
      typeof value.field === 'string' &&
      this.hasOwn(value, 'oldValue') &&
      this.hasOwn(value, 'newValue')
    );
  }

  /** Same label as maskShareholderRowPII, so masking an already masked row changes nothing. */
  private shareholderLabel(shareholderId: unknown, shareholderNumber?: unknown): string {
    if (typeof shareholderNumber === 'number' && shareholderNumber > 0) {
      return `Aandeelhouder #${shareholderNumber}`;
    }
    return typeof shareholderId === 'string' && shareholderId.length > 0
      ? `Aandeelhouder #${shareholderId.slice(-4)}`
      : '***';
  }

  private isEmailAddress(value: unknown): value is string {
    return typeof value === 'string' && value.includes('@');
  }

  private hasOwn(value: Record<string, unknown>, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(value, key);
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  private mapError(error: unknown): McpError {
    // The SDK sends only the message, so the stable code goes in front of it,
    // and the structured body goes in `data` for clients that read it.
    if (error instanceof PlanLimitException) {
      const body = error.getResponse() as Record<string, unknown>;
      return this.mcpError(
        ErrorCode.InvalidParams,
        `${PLAN_LIMIT_CODE} (${String(body.feature)}): ${error.message}`,
        { code: PLAN_LIMIT_CODE, feature: body.feature, limit: body.limit },
      );
    }

    if (error instanceof HttpException) {
      const code =
        error.getStatus() >= 400 && error.getStatus() < 500
          ? ErrorCode.InvalidParams
          : ErrorCode.InvalidRequest;
      return this.mcpError(code, error.message);
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') {
        return this.mcpError(ErrorCode.InvalidParams, 'Not found');
      }
      if (error.code === 'P2002') {
        return this.mcpError(ErrorCode.InvalidParams, 'Already exists (duplicate)');
      }
      return this.mcpError(ErrorCode.InvalidParams, 'Invalid input');
    }

    if (
      error instanceof Prisma.PrismaClientValidationError ||
      error instanceof Prisma.PrismaClientUnknownRequestError
    ) {
      return this.mcpError(ErrorCode.InvalidParams, 'Invalid input');
    }

    // Everything else, including PrismaClientInitializationError and
    // PrismaClientRustPanicError, is a server failure: log it, hide the details.
    this.logger.error(error);
    return this.mcpError(ErrorCode.InternalError, 'Internal error');
  }

  private mcpError(code: ErrorCode, message: string, data?: unknown): McpError {
    const error = new McpError(code, message, data);
    // Rekog rethrows McpError; the SDK serializes `.message`, so remove its local code prefix.
    error.message = message;
    return error;
  }
}
