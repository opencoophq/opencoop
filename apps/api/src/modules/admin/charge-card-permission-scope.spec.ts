jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('./reports.service', () => ({
  ReportsService: class ReportsServiceMock {},
}));
jest.mock('../register/register.service', () => ({
  RegisterService: class RegisterServiceMock {},
}));

import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_ROLES } from '@opencoop/shared';
import { AdminController } from './admin.controller';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RegisterController } from '../register/register.controller';

/**
 * canManageChargeCards opens the charge-card list with the shipping contact
 * (issue #404). It must open nothing on the shareholder or register routes,
 * and must not lift the canViewPII masking there.
 */
const CHARGE_CARDS_ONLY = {
  ...Object.fromEntries(Object.keys(DEFAULT_ROLES.Admin).map((key) => [key, false])),
  canManageChargeCards: true,
};

function context(
  controller: Function,
  handler: Function,
  permissions: Record<string, boolean>,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { id: 'u1', role: 'COOP_ADMIN', coopPermissions: { 'coop-1': permissions } },
        params: { coopId: 'coop-1' },
      }),
    }),
  } as unknown as ExecutionContext;
}

const guard = new PermissionGuard(new Reflector());

describe('canManageChargeCards alone', () => {
  const admin = AdminController.prototype as unknown as Record<string, Function>;
  const register = RegisterController.prototype as unknown as Record<string, Function>;

  it.each([
    'getShareholders',
    'getShareholder',
    'getShareholderMinors',
    'updateShareholder',
    'getShareholderRegister',
  ])('gets 403 on AdminController.%s', (handler) => {
    expect(typeof admin[handler]).toBe('function');
    expect(() =>
      guard.canActivate(context(AdminController, admin[handler], CHARGE_CARDS_ONLY)),
    ).toThrow('Insufficient permissions');
  });

  it('gets 403 on the formal register', () => {
    expect(() =>
      guard.canActivate(context(RegisterController, register.holdings, CHARGE_CARDS_ONLY)),
    ).toThrow('Insufficient permissions');
  });

  it('does not unmask the shareholder list next to canManageShareholders without canViewPII', async () => {
    const controller = Object.create(AdminController.prototype) as any;
    controller.shareholdersService = {
      findAll: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'sh-abcd1234',
            memberNumber: 7,
            firstName: 'Fien',
            lastName: 'Vermeulen',
            email: 'fien@example.be',
            phone: '+32 470 12 34 56',
          },
        ],
        total: 1,
      }),
    };
    const user = {
      id: 'u1',
      role: 'COOP_ADMIN',
      coopPermissions: {
        'coop-1': { canManageChargeCards: true, canManageShareholders: true, canViewPII: false },
      },
    };

    const result = await controller.getShareholders('coop-1', user);

    const text = JSON.stringify(result);
    expect(text).not.toContain('Fien');
    expect(text).not.toContain('fien@example.be');
    expect(text).not.toContain('+32 470 12 34 56');
  });
});

describe('DEFAULT_ROLES and canManageChargeCards', () => {
  it('grants it to Admin only', () => {
    for (const [name, permissions] of Object.entries(DEFAULT_ROLES)) {
      expect({ name, value: permissions.canManageChargeCards }).toEqual({
        name,
        value: name === 'Admin',
      });
    }
  });
});
