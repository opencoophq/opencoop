import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { customDomainsEnabledFromEnv } from '../../common/urls/custom-domains-flag';

export const RESOLVER_SECRET_HEADER = 'x-opencoop-resolver-secret';
export const MIN_RESOLVER_SECRET_LENGTH = 32;

let warnedMissingSecret = false;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Lets a request through only when custom domains are on and the request carries the
 * shared secret (`HOST_RESOLVER_SECRET`) in `x-opencoop-resolver-secret`. Every refusal
 * is a plain 404, so the route looks absent to anyone without the secret.
 */
@Injectable()
export class HostResolverSecretGuard implements CanActivate {
  private readonly logger = new Logger(HostResolverSecretGuard.name);

  canActivate(context: ExecutionContext): boolean {
    if (!customDomainsEnabledFromEnv()) throw new NotFoundException();

    const secret = process.env.HOST_RESOLVER_SECRET;
    if (typeof secret !== 'string' || secret.length < MIN_RESOLVER_SECRET_LENGTH) {
      if (!warnedMissingSecret) {
        warnedMissingSecret = true;
        this.logger.warn(
          `HOST_RESOLVER_SECRET is unset or shorter than ${MIN_RESOLVER_SECRET_LENGTH} characters; /hosts/resolve returns 404`,
        );
      }
      throw new NotFoundException();
    }

    const request = context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>();
    const provided = request.headers[RESOLVER_SECRET_HEADER];
    if (typeof provided !== 'string' || provided.length === 0) throw new NotFoundException();
    // Equal-length digests, so timingSafeEqual never throws and the length is not leaked.
    if (!timingSafeEqual(digest(provided), digest(secret))) throw new NotFoundException();
    return true;
  }
}
