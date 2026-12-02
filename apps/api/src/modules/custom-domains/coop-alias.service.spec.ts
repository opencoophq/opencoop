import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CoopAliasService } from './coop-alias.service';
import type { ProEntitlementCoop } from './pro-entitlement';
import { ENTITLEMENT } from '../../test-utils/pro-entitlement';

type Row = ProEntitlementCoop & { slug: string; country: string; aliasEnabled: boolean };

function setup(row: Row | null) {
  const tx = {
    coop: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ ...row, ...data })),
    },
  };
  const prisma = {
    coop: { findUnique: jest.fn().mockResolvedValue(row) },
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const order: string[] = [];
  prisma.$transaction.mockImplementation(async (fn: (client: typeof tx) => unknown) => {
    const result = await fn(tx);
    order.push('commit');
    return result;
  });
  const hosts = {
    invalidateCoop: jest.fn(async () => {
      order.push('invalidateCoop');
    }),
    invalidateHost: jest.fn().mockResolvedValue(undefined),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = new CoopAliasService(prisma as any, audit as any, hosts as any);
  return { service, prisma, tx, audit, hosts, order };
}

const pro: Row = {
  slug: 'bronsgroen',
  country: 'BE',
  ...ENTITLEMENT.pro,
  aliasEnabled: false,
};
const actor = { actorId: 'user-1', ipAddress: '127.0.0.1', userAgent: 'jest' };

describe('CoopAliasService', () => {
  it('lets a Pro coop switch the alias on, and logs ALIAS_ENABLE', async () => {
    const { service, tx, audit } = setup(pro);

    const state = await service.set('coop-1', true, actor);

    expect(state).toEqual({
      aliasHost: 'bronsgroen.opencoop.be',
      cnameTarget: 'bronsgroen.opencoop.be',
      enabled: true,
      requested: true,
      eligible: true,
    });
    expect(tx.coop.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'coop-1' }, data: { aliasEnabled: true } }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      {
        coopId: 'coop-1',
        entity: 'CustomDomain',
        entityId: 'coop-1',
        action: 'ALIAS_ENABLE',
        changes: [{ field: 'aliasEnabled', oldValue: false, newValue: true }],
        ...actor,
      },
      tx,
    );
  });

  it.each(['ESSENTIALS', 'FREE'])('refuses to switch it on for a %s coop', async (plan) => {
    const { service, tx, audit } = setup({ ...pro, plan });

    const err = await service.set('coop-1', true, actor).catch((e) => e);

    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toMatch(/Professional plan/);
    expect(tx.coop.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it.each(['proLapsed', 'proCanceled', 'proTrialExpired', 'essentialsTrial'] as const)(
    'refuses to switch it on for a coop on %s',
    async (state) => {
      const { service, tx, audit } = setup({ ...pro, ...ENTITLEMENT[state] });

      const err = await service.set('coop-1', true, actor).catch((e) => e);

      expect(err).toBeInstanceOf(ForbiddenException);
      expect(tx.coop.update).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    },
  );

  it.each(['proInvoiced', 'proTrialRunning'] as const)(
    'lets a coop on %s switch it on',
    async (state) => {
      const { service } = setup({ ...pro, ...ENTITLEMENT[state] });

      await expect(service.set('coop-1', true, actor)).resolves.toMatchObject({ enabled: true });
    },
  );

  it('lets a lapsed Pro coop switch it off', async () => {
    const { service, tx } = setup({ ...pro, ...ENTITLEMENT.proLapsed, aliasEnabled: true });

    const state = await service.set('coop-1', false, actor);

    expect(state).toMatchObject({ enabled: false, requested: false, eligible: false });
    expect(tx.coop.update).toHaveBeenCalled();
  });

  it('lets a downgraded coop switch it off, and logs ALIAS_DISABLE', async () => {
    const { service, tx, audit } = setup({ ...pro, plan: 'FREE', aliasEnabled: true });

    const state = await service.set('coop-1', false, actor);

    expect(state).toEqual(expect.objectContaining({ enabled: false, requested: false }));
    expect(tx.coop.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { aliasEnabled: false } }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ALIAS_DISABLE',
        changes: [{ field: 'aliasEnabled', oldValue: true, newValue: false }],
      }),
      tx,
    );
  });

  it('writes and logs nothing when the value does not change', async () => {
    const { service, tx, audit } = setup({ ...pro, aliasEnabled: true });

    const state = await service.set('coop-1', true, actor);

    expect(state.enabled).toBe(true);
    expect(tx.coop.update).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('allows switching off an alias that is already off, on any plan', async () => {
    const { service, audit } = setup({ ...pro, plan: 'FREE' });
    await expect(service.set('coop-1', false)).resolves.toEqual(
      expect.objectContaining({ enabled: false }),
    );
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('reads the alias as off after a downgrade, and keeps the stored choice', async () => {
    const { service } = setup({ ...pro, plan: 'ESSENTIALS', aliasEnabled: true });
    expect(await service.get('coop-1')).toEqual({
      aliasHost: 'bronsgroen.opencoop.be',
      cnameTarget: 'bronsgroen.opencoop.be',
      enabled: false,
      requested: true,
      eligible: false,
    });
  });

  it('uses opencoop.eu for a coop outside Belgium', async () => {
    const { service } = setup({ ...pro, slug: 'zukunftdorf', country: 'DE' });
    expect((await service.get('coop-1')).aliasHost).toBe('zukunftdorf.opencoop.eu');
  });

  it('reads only the requested coop', async () => {
    const { service, prisma } = setup(pro);
    await service.get('coop-1');
    expect(prisma.coop.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'coop-1' } }),
    );
  });

  it('answers 404 for an unknown coop', async () => {
    const { service } = setup(null);
    await expect(service.get('nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.set('nope', false)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('host resolver cache', () => {
    it.each([
      ['on', pro, true],
      ['off', { ...pro, aliasEnabled: true, plan: 'ESSENTIALS' }, false],
    ] as const)('clears the coop after a switch %s commits', async (_label, row, enabled) => {
      const { service, hosts, order } = setup(row);

      await service.set('coop-1', enabled, actor);

      expect(hosts.invalidateCoop).toHaveBeenCalledTimes(1);
      expect(hosts.invalidateCoop).toHaveBeenCalledWith('coop-1');
      expect(order).toEqual(['commit', 'invalidateCoop']);
    });

    it('returns the committed state when the cache invalidation throws', async () => {
      const { service, hosts } = setup(pro);
      hosts.invalidateCoop.mockRejectedValueOnce(new Error('redis down'));

      const state = await service.set('coop-1', true, actor);

      expect(state.enabled).toBe(true);
    });

    it('leaves the cache alone when the value does not change', async () => {
      const { service, hosts } = setup({ ...pro, aliasEnabled: true });

      await service.set('coop-1', true, actor);

      expect(hosts.invalidateCoop).not.toHaveBeenCalled();
      expect(hosts.invalidateHost).not.toHaveBeenCalled();
    });

    it('leaves the cache alone when switching on is refused', async () => {
      const { service, hosts } = setup({ ...pro, plan: 'ESSENTIALS' });

      await service.set('coop-1', true, actor).catch(() => undefined);

      expect(hosts.invalidateCoop).not.toHaveBeenCalled();
    });
  });
});
