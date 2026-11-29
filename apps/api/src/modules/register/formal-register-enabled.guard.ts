import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export const FORMAL_REGISTER_DISABLED = 'Formal register is not enabled for this coop';

/**
 * The single switch for every formal-register route: 404 unless
 * Coop.formalRegisterEnabled is on for the coop in the route.
 */
@Injectable()
export class FormalRegisterEnabledGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const coopId: unknown = context.switchToHttp().getRequest().params?.coopId;
    if (typeof coopId !== 'string' || coopId === '') {
      throw new NotFoundException(FORMAL_REGISTER_DISABLED);
    }
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { formalRegisterEnabled: true },
    });
    if (!coop?.formalRegisterEnabled) {
      throw new NotFoundException(FORMAL_REGISTER_DISABLED);
    }
    return true;
  }
}
