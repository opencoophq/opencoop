// documents.service pulls in @react-pdf/renderer (ESM-only) through CoopsService.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { SystemController } from './system.controller';

/** #366: only a system admin approves or revokes reverse charge. */
describe('SystemController reverse-charge approval routes (#366)', () => {
  const guard = new RolesGuard(new Reflector());
  const routes: Array<[string, RequestMethod]> = [
    ['approveReverseCharge', RequestMethod.PUT],
    ['revokeReverseCharge', RequestMethod.DELETE],
  ];

  const handler = (name: string) => (SystemController.prototype as any)[name];

  function context(name: string, user: Record<string, unknown> | undefined): ExecutionContext {
    return {
      getHandler: () => handler(name),
      getClass: () => SystemController,
      switchToHttp: () => ({ getRequest: () => ({ user, params: { id: 'coop_1' } }) }),
    } as unknown as ExecutionContext;
  }

  it('guards the controller with JwtAuthGuard and RolesGuard for SYSTEM_ADMIN', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, SystemController) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([JwtAuthGuard, RolesGuard]));
    expect(Reflect.getMetadata(ROLES_KEY, SystemController)).toEqual(['SYSTEM_ADMIN']);
  });

  it.each(routes)('%s is mapped to coops/:id/reverse-charge-approval', (name, method) => {
    expect(Reflect.getMetadata(PATH_METADATA, handler(name))).toBe(
      'coops/:id/reverse-charge-approval',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler(name))).toBe(method);
  });

  it.each(routes)('%s has no method-level role override', (name) => {
    expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toBeUndefined();
  });

  it.each(routes)('%s refuses a coop admin', (name) => {
    expect(guard.canActivate(context(name, { role: 'COOP_ADMIN' }))).toBe(false);
  });

  it.each(routes)('%s refuses a shareholder and an anonymous request', (name) => {
    expect(guard.canActivate(context(name, { role: 'SHAREHOLDER' }))).toBe(false);
    expect(guard.canActivate(context(name, undefined))).toBe(false);
  });

  it.each(routes)('%s allows a system admin', (name) => {
    expect(guard.canActivate(context(name, { role: 'SYSTEM_ADMIN' }))).toBe(true);
  });
});
