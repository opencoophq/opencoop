import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { BillingController } from './billing.controller';

/** #358: only admins who may manage settings can start checkout, upgrade, open the portal or confirm a payment. */
describe('BillingController permissions (#358)', () => {
  const guard = new PermissionGuard(new Reflector());
  const writeRoutes = [
    'createCheckoutSession',
    'upgradeToProfessional',
    'createPortalSession',
    'createPaymentConfirmationLink',
  ];

  function context(handler: string, user: Record<string, unknown>): ExecutionContext {
    return {
      getHandler: () => (BillingController.prototype as any)[handler],
      getClass: () => BillingController,
      switchToHttp: () => ({ getRequest: () => ({ user, params: { coopId: 'coop-1' } }) }),
    } as unknown as ExecutionContext;
  }

  const admin = (canManageSettings: boolean) => ({
    role: 'COOP_ADMIN',
    coopPermissions: { 'coop-1': { canManageSettings } },
  });

  it('runs PermissionGuard after CoopGuard on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, BillingController) as unknown[];
    expect(guards).toContain(PermissionGuard);
    expect(guards.indexOf(PermissionGuard)).toBeGreaterThan(guards.indexOf(CoopGuard));
  });

  it.each(writeRoutes)('%s requires canManageSettings', (handler) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, (BillingController.prototype as any)[handler]),
    ).toEqual(['canManageSettings']);
  });

  it.each(writeRoutes)('%s allows a coop admin with canManageSettings', (handler) => {
    expect(guard.canActivate(context(handler, admin(true)))).toBe(true);
  });

  it.each(writeRoutes)('%s refuses a coop admin without canManageSettings', (handler) => {
    expect(() => guard.canActivate(context(handler, admin(false)))).toThrow(ForbiddenException);
  });

  it.each(writeRoutes)('%s lets a system admin through', (handler) => {
    expect(guard.canActivate(context(handler, { role: 'SYSTEM_ADMIN' }))).toBe(true);
  });

  it('leaves GET billing info open to every coop admin', () => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, BillingController.prototype.getBillingInfo),
    ).toBeUndefined();
    expect(guard.canActivate(context('getBillingInfo', admin(false)))).toBe(true);
  });
});
