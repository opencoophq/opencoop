import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { customDomainGate } from './custom-domain.service';

/**
 * Runs before every other guard on the custom domain routes. With either flag
 * off the route answers 404 before authentication, the subscription lookup or
 * any other database read, so the feature does not show that it exists.
 */
@Injectable()
export class CustomDomainsEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (customDomainGate() === 'off') throw new NotFoundException();
    return true;
  }
}
