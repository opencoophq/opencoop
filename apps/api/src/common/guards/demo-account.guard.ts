import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { assertNotDemoAccount } from '../demo/demo-account';

/**
 * Refuses a credential change by a shared demo account with 403 DEMO_ACCOUNT_READ_ONLY.
 *
 * Put it after JwtAuthGuard on every route that changes how someone signs in: password,
 * MFA, passkeys, API keys. It reads the caller's login e-mail from the database by the
 * authenticated user id, so neither the request body nor a token claim decides it.
 * Without an authenticated user it refuses (fail closed): placed before JwtAuthGuard it
 * would otherwise never see the caller.
 */
@Injectable()
export class DemoAccountGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = context.switchToHttp().getRequest();
    if (!user?.id) return false;
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true },
    });
    assertNotDemoAccount(row?.email);
    return true;
  }
}
