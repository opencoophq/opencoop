/**
 * Typed errors for the Cloudflare for SaaS client. Messages and toJSON() carry
 * only safe fields: never the API token, the Authorization header, or a body.
 */
export interface CloudflareApiErrorDetail {
  code: number;
  message: string;
}

export type CloudflareSaasErrorCode =
  | 'disabled'
  | 'config'
  | 'validation'
  | 'rate_limit'
  | 'client'
  | 'not_found'
  | 'conflict'
  | 'server'
  | 'network'
  | 'response';

export class CloudflareSaasError extends Error {
  constructor(
    readonly code: CloudflareSaasErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }

  toJSON(): Record<string, unknown> {
    return { name: this.name, code: this.code, message: this.message };
  }
}

export class CloudflareSaasDisabledError extends CloudflareSaasError {
  constructor() {
    super('disabled', 'Cloudflare for SaaS is disabled (CLOUDFLARE_SAAS_ENABLED is not true)');
  }
}

export class CloudflareSaasConfigError extends CloudflareSaasError {
  constructor(readonly missing: string[]) {
    super('config', `Cloudflare for SaaS config is missing or invalid: ${missing.join(', ')}`);
  }

  toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), missing: this.missing };
  }
}

export class CloudflareSaasValidationError extends CloudflareSaasError {
  constructor(message: string) {
    super('validation', message);
  }
}

export class CloudflareSaasRateLimitError extends CloudflareSaasError {
  readonly status = 429;

  constructor(
    message: string,
    readonly retryAfterSeconds: number | null,
    readonly errors: CloudflareApiErrorDetail[] = [],
  ) {
    super('rate_limit', message);
  }

  toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      status: this.status,
      retryAfterSeconds: this.retryAfterSeconds,
      errors: this.errors,
    };
  }
}

export class CloudflareSaasClientError extends CloudflareSaasError {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: CloudflareApiErrorDetail[] = [],
    code: CloudflareSaasErrorCode = 'client',
  ) {
    super(code, message);
  }

  toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), status: this.status, errors: this.errors };
  }
}

export class CloudflareSaasNotFoundError extends CloudflareSaasClientError {
  constructor(message: string, errors: CloudflareApiErrorDetail[] = []) {
    super(message, 404, errors, 'not_found');
  }
}

/** HTTP 409. Code 1406 means the hostname already exists: reconcile with listCustomHostnames. */
export class CloudflareSaasConflictError extends CloudflareSaasClientError {
  constructor(message: string, errors: CloudflareApiErrorDetail[] = []) {
    super(message, 409, errors, 'conflict');
  }

  get duplicateHostname(): boolean {
    return this.errors.some((e) => e.code === 1406);
  }
}

export class CloudflareSaasServerError extends CloudflareSaasError {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: CloudflareApiErrorDetail[] = [],
    readonly retryAfterSeconds: number | null = null,
  ) {
    super('server', message);
  }

  toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      status: this.status,
      retryAfterSeconds: this.retryAfterSeconds,
      errors: this.errors,
    };
  }
}

export class CloudflareSaasNetworkError extends CloudflareSaasError {
  constructor(
    message: string,
    readonly timedOut: boolean,
  ) {
    super('network', message);
  }

  toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), timedOut: this.timedOut };
  }
}

export class CloudflareSaasResponseError extends CloudflareSaasError {
  constructor(
    message: string,
    readonly status: number,
    readonly errors: CloudflareApiErrorDetail[] = [],
  ) {
    super('response', message);
  }

  toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), status: this.status, errors: this.errors };
  }
}
