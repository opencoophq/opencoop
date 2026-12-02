import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import {
  assertNoPlatformRole,
  HOST_SCOPE_CLAIMS,
  isPlatformRole,
  PLATFORM_ROLE_ON_TENANT_HOST,
  restrictCoopClaims,
  sameScope,
  scopeClaims,
  scopeFromClaims,
} from './host-session-scope';

const A = { coopId: 'coop-a', host: 'leden.example.be' };
const B = { coopId: 'coop-b', host: 'coop-b.opencoop.be' };

describe('host-session-scope helpers', () => {
  it('names the claims scopeCoopId and scopeHost', () => {
    expect(HOST_SCOPE_CLAIMS).toEqual({ coopId: 'scopeCoopId', host: 'scopeHost' });
    expect(scopeClaims(A)).toEqual({ scopeCoopId: 'coop-a', scopeHost: 'leden.example.be' });
    expect(scopeClaims(null)).toEqual({});
    expect(scopeClaims(undefined)).toEqual({});
  });

  it('reads a scope back from claims or a refresh-token row', () => {
    expect(scopeFromClaims(scopeClaims(A))).toEqual(A);
    expect(scopeFromClaims({})).toBeNull();
    expect(scopeFromClaims({ scopeCoopId: null, scopeHost: null })).toBeNull();
  });

  it.each([
    { scopeCoopId: 'coop-a' },
    { scopeHost: 'leden.example.be' },
    { scopeCoopId: '', scopeHost: 'leden.example.be' },
    { scopeCoopId: 'coop-a', scopeHost: 42 },
  ])('refuses a half or malformed scope %j', (claims) => {
    expect(() => scopeFromClaims(claims)).toThrow(UnauthorizedException);
  });

  it('compares scopes: equal only when both null or same coop and host', () => {
    expect(sameScope(null, null)).toBe(true);
    expect(sameScope(undefined, null)).toBe(true);
    expect(sameScope(A, { ...A })).toBe(true);
    expect(sameScope(A, null)).toBe(false);
    expect(sameScope(null, A)).toBe(false);
    expect(sameScope(A, B)).toBe(false);
    expect(sameScope(A, { ...A, host: 'other.example.be' })).toBe(false);
    expect(sameScope(A, { ...A, coopId: 'coop-b' })).toBe(false);
  });

  it('refuses SYSTEM_ADMIN on a coop host with a stable code, and allows it on the platform', () => {
    expect(isPlatformRole('SYSTEM_ADMIN')).toBe(true);
    expect(isPlatformRole('COOP_ADMIN')).toBe(false);
    expect(() => assertNoPlatformRole({ role: 'SYSTEM_ADMIN' }, null)).not.toThrow();
    expect(() => assertNoPlatformRole({ role: 'COOP_ADMIN' }, A)).not.toThrow();
    expect(() => assertNoPlatformRole({ role: 'SHAREHOLDER' }, A)).not.toThrow();
    try {
      assertNoPlatformRole({ role: 'SYSTEM_ADMIN' }, A);
      throw new Error('expected a refusal');
    } catch (err) {
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toMatchObject({
        code: PLATFORM_ROLE_ON_TENANT_HOST,
      });
    }
  });

  it('keeps only the scope coop in coopIds and coopPermissions', () => {
    const claims = {
      coopIds: ['coop-a', 'coop-b'],
      coopPermissions: { 'coop-a': { canX: true }, 'coop-b': { canX: true } },
    };
    expect(restrictCoopClaims(claims, A)).toEqual({
      coopIds: ['coop-a'],
      coopPermissions: { 'coop-a': { canX: true } },
    });
    expect(restrictCoopClaims(claims, { coopId: 'coop-z', host: 'z.example.be' })).toEqual({});
    expect(restrictCoopClaims(claims, null)).toBe(claims);
  });
});
