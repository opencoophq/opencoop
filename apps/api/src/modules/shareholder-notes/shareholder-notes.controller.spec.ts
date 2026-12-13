import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { CoopGuard } from '../../common/guards/coop.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { actorFrom, ShareholderNotesController } from './shareholder-notes.controller';

describe('ShareholderNotesController', () => {
  it('runs behind the admin guard chain', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, ShareholderNotesController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
      CoopGuard,
      SubscriptionGuard,
      PermissionGuard,
    ]);
    expect(Reflect.getMetadata('roles', ShareholderNotesController)).toEqual([
      'SYSTEM_ADMIN',
      'COOP_ADMIN',
    ]);
  });

  it('needs canManageShareholders and canViewPII on every route', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ShareholderNotesController)).toEqual([
      'canManageShareholders',
      'canViewPII',
    ]);
  });

  describe('PermissionGuard on this controller', () => {
    const guard = new PermissionGuard(new Reflector());
    const run = (user: unknown) =>
      guard.canActivate({
        getHandler: () => ShareholderNotesController.prototype.list,
        getClass: () => ShareholderNotesController,
        switchToHttp: () => ({ getRequest: () => ({ user, params: { coopId: 'c1' } }) }),
      } as any);
    const admin = (perms: Record<string, boolean>) => ({
      id: 'u1',
      role: 'COOP_ADMIN',
      coopPermissions: { c1: perms },
    });

    it('lets an admin with both permissions through', () => {
      expect(run(admin({ canManageShareholders: true, canViewPII: true }))).toBe(true);
    });

    it.each([
      [{ canManageShareholders: true, canViewPII: false }],
      [{ canManageShareholders: false, canViewPII: true }],
      [{}],
    ])('refuses %j', (perms) => {
      expect(() => run(admin(perms))).toThrow(ForbiddenException);
    });

    it('refuses an admin of another coop', () => {
      expect(() =>
        run({ id: 'u1', role: 'COOP_ADMIN', coopPermissions: { other: { canViewPII: true } } }),
      ).toThrow(ForbiddenException);
    });
  });

  it('maps canManageAdmins and SYSTEM_ADMIN from the session onto the actor', () => {
    expect(
      actorFrom(
        {
          id: 'u1',
          email: 'a@example.test',
          role: 'COOP_ADMIN',
          coopPermissions: { c1: { canManageAdmins: true } as any },
        },
        'c1',
      ),
    ).toEqual({ userId: 'u1', isSystemAdmin: false, canManageAdmins: true });
    expect(
      actorFrom(
        {
          id: 'u1',
          email: 'a@example.test',
          role: 'COOP_ADMIN',
          coopPermissions: { c2: { canManageAdmins: true } as any },
        },
        'c1',
      ),
    ).toEqual({ userId: 'u1', isSystemAdmin: false, canManageAdmins: false });
    expect(actorFrom({ id: 's', email: 's@example.test', role: 'SYSTEM_ADMIN' }, 'c1')).toEqual({
      userId: 's',
      isSystemAdmin: true,
      canManageAdmins: false,
    });
  });
});
