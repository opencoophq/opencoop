import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';

/** #366: a system admin approves reverse charge for one exact VAT number. */
describe('BillingService reverse-charge approval (#366)', () => {
  const prisma: any = {
    coop: { findUnique: jest.fn(), update: jest.fn() },
    $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  const vies = { check: jest.fn() };
  const stripe = {
    checkout: { sessions: { list: jest.fn(), expire: jest.fn() } },
  };
  const audit = { log: jest.fn() };
  const service = new BillingService(
    prisma as any,
    stripe as any,
    new AppUrlService(),
    vies as any,
    {} as any,
    audit as any,
    { invalidateCoop: jest.fn().mockResolvedValue(undefined) } as any,
  );

  const approvalSelect = {
    id: true,
    reverseChargeRequestedVat: true,
    reverseChargeRequestedAt: true,
    reverseChargeApprovedVat: true,
    reverseChargeApprovedAt: true,
    reverseChargeApprovedById: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn((service as any).logger, 'log').mockImplementation(() => undefined);
    jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    (service as any).stripe = stripe;
    prisma.coop.findUnique.mockResolvedValue({ id: 'coop_1' });
    stripe.checkout.sessions.list.mockResolvedValue({ data: [] });
    stripe.checkout.sessions.expire.mockResolvedValue({});
    audit.log.mockResolvedValue(undefined);
    prisma.coop.update.mockImplementation(async ({ data }) => ({ id: 'coop_1', ...data }));
  });

  describe('approveReverseCharge', () => {
    it('stores the normalised number, the time and the admin id', async () => {
      const result = await service.approveReverseCharge('coop_1', 'nl 1234.56789.b01', 'admin_1');

      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop_1' },
        data: {
          reverseChargeApprovedVat: 'NL123456789B01',
          reverseChargeApprovedAt: expect.any(Date),
          reverseChargeApprovedById: 'admin_1',
        },
        select: approvalSelect,
      });
      expect(result.reverseChargeApprovedVat).toBe('NL123456789B01');
      expect(vies.check).not.toHaveBeenCalled();
    });

    it('accepts a Greek number with the EL prefix', async () => {
      await service.approveReverseCharge('coop_1', 'EL123456789', 'admin_1');

      expect(prisma.coop.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ reverseChargeApprovedVat: 'EL123456789' }),
        }),
      );
    });

    it.each([
      ['a Belgian number', 'BE0123456789'],
      ['a UK number', 'GB123456789'],
      ['a US number', 'US123456789'],
      ['a malformed number', 'NL12345'],
      ['an empty string', '   '],
      ['a non-string', 123456789],
      ['null', null],
    ])('refuses %s with 400 and writes nothing', async (_label, raw) => {
      await expect(service.approveReverseCharge('coop_1', raw, 'admin_1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expect(vies.check).not.toHaveBeenCalled();
    });

    it('answers 404 for a coop that does not exist', async () => {
      prisma.coop.findUnique.mockResolvedValue(null);

      await expect(
        service.approveReverseCharge('missing', 'NL123456789B01', 'admin_1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('writes an audit row with the old and new approval, by the admin', async () => {
      const earlier = new Date('2026-11-01T10:00:00Z');
      prisma.coop.findUnique.mockResolvedValue({
        id: 'coop_1',
        reverseChargeApprovedVat: 'NL111111111B01',
        reverseChargeApprovedAt: earlier,
        reverseChargeApprovedById: 'admin_0',
      });

      await service.approveReverseCharge('coop_1', 'NL123456789B01', 'admin_1');

      expect(audit.log).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledWith(
        {
          coopId: 'coop_1',
          entity: 'Coop',
          entityId: 'coop_1',
          action: 'UPDATE',
          actorId: 'admin_1',
          changes: [
            {
              field: 'reverseChargeApprovedVat',
              oldValue: 'NL111111111B01',
              newValue: 'NL123456789B01',
            },
            { field: 'reverseChargeApprovedAt', oldValue: earlier, newValue: expect.any(Date) },
            { field: 'reverseChargeApprovedById', oldValue: 'admin_0', newValue: 'admin_1' },
          ],
        },
        prisma,
      );
    });
  });

  describe('revokeReverseCharge', () => {
    it('clears the approval and keeps the request', async () => {
      await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop_1' },
        data: {
          reverseChargeApprovedVat: null,
          reverseChargeApprovedAt: null,
          reverseChargeApprovedById: null,
        },
        select: approvalSelect,
      });
      const data = prisma.coop.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('reverseChargeRequestedVat');
      expect(data).not.toHaveProperty('reverseChargeRequestedAt');
      expect(vies.check).not.toHaveBeenCalled();
    });

    it('answers 404 for a coop that does not exist', async () => {
      prisma.coop.findUnique.mockResolvedValue(null);

      await expect(service.revokeReverseCharge('missing', 'admin_2')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.coop.update).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.list).not.toHaveBeenCalled();
    });

    const approvedCoop = (stripeCustomerId: string | null) => ({
      id: 'coop_1',
      reverseChargeRequestedVat: 'NL123456789B01',
      reverseChargeApprovedVat: 'NL123456789B01',
      reverseChargeApprovedAt: new Date('2026-11-01T10:00:00Z'),
      reverseChargeApprovedById: 'admin_1',
      subscription: stripeCustomerId ? { stripeCustomerId } : null,
    });
    const session = (id: string, vatTreatment?: string) => ({
      id,
      metadata: vatTreatment ? { vatTreatment } : {},
    });

    it('expires only the open reverse-charge sessions of the customer, after clearing', async () => {
      prisma.coop.findUnique.mockResolvedValue(approvedCoop('cus_1'));
      stripe.checkout.sessions.list.mockResolvedValue({
        data: [
          session('cs_rc', 'REVERSE_CHARGE'),
          session('cs_domestic', 'DOMESTIC'),
          session('cs_pending', 'EU_PENDING_APPROVAL'),
          session('cs_none'),
        ],
      });

      await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(stripe.checkout.sessions.list).toHaveBeenCalledWith(
        expect.objectContaining({ customer: 'cus_1', status: 'open' }),
      );
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledTimes(1);
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_rc');
      expect(prisma.coop.update.mock.invocationCallOrder[0]).toBeLessThan(
        stripe.checkout.sessions.list.mock.invocationCallOrder[0],
      );
    });

    it('writes an audit row that keeps the previous approver', async () => {
      const coop = approvedCoop('cus_1');
      prisma.coop.findUnique.mockResolvedValue(coop);

      await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(audit.log).toHaveBeenCalledWith(
        {
          coopId: 'coop_1',
          entity: 'Coop',
          entityId: 'coop_1',
          action: 'UPDATE',
          actorId: 'admin_2',
          changes: [
            { field: 'reverseChargeApprovedVat', oldValue: 'NL123456789B01', newValue: null },
            {
              field: 'reverseChargeApprovedAt',
              oldValue: coop.reverseChargeApprovedAt,
              newValue: null,
            },
            { field: 'reverseChargeApprovedById', oldValue: 'admin_1', newValue: null },
          ],
        },
        prisma,
      );
    });

    it('passes no changes for a coop without an approval, so no audit row is written', async () => {
      prisma.coop.findUnique.mockResolvedValue({ id: 'coop_1', subscription: null });

      await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', changes: [] }),
        prisma,
      );
    });

    it('writes the update and the audit row in one transaction', async () => {
      prisma.coop.findUnique.mockResolvedValue(approvedCoop(null));
      audit.log.mockRejectedValueOnce(new Error('audit down'));

      await expect(service.revokeReverseCharge('coop_1', 'admin_2')).rejects.toThrow('audit down');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.coop.update).toHaveBeenCalledTimes(1);
    });

    it('still revokes and audits when one expire fails, and tries the others', async () => {
      prisma.coop.findUnique.mockResolvedValue(approvedCoop('cus_1'));
      stripe.checkout.sessions.list.mockResolvedValue({
        data: [session('cs_a', 'REVERSE_CHARGE'), session('cs_b', 'REVERSE_CHARGE')],
      });
      stripe.checkout.sessions.expire.mockRejectedValueOnce(new Error('already complete'));

      const result = await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(result.reverseChargeApprovedVat).toBeNull();
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_a');
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_b');
      expect((service as any).logger.warn).toHaveBeenCalledWith(expect.stringContaining('cs_a'));
      expect(audit.log).toHaveBeenCalledTimes(1);
    });

    it('still revokes and audits when listing the sessions fails', async () => {
      prisma.coop.findUnique.mockResolvedValue(approvedCoop('cus_1'));
      stripe.checkout.sessions.list.mockRejectedValue(new Error('stripe down'));

      const result = await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(result.reverseChargeApprovedVat).toBeNull();
      expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledTimes(1);
    });

    it('skips Stripe without a customer, and still revokes and audits', async () => {
      prisma.coop.findUnique.mockResolvedValue(approvedCoop(null));

      const result = await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(result.reverseChargeApprovedVat).toBeNull();
      expect(stripe.checkout.sessions.list).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledTimes(1);
    });

    it('skips Stripe when it is not configured, and still revokes and audits', async () => {
      (service as any).stripe = null;
      prisma.coop.findUnique.mockResolvedValue(approvedCoop('cus_1'));

      const result = await service.revokeReverseCharge('coop_1', 'admin_2');

      expect(result.reverseChargeApprovedVat).toBeNull();
      expect(stripe.checkout.sessions.list).not.toHaveBeenCalled();
      expect(audit.log).toHaveBeenCalledTimes(1);
    });
  });

  describe('getBillingInfo', () => {
    const coop = (overrides: Record<string, unknown>) => ({
      id: 'coop_1',
      plan: 'ESSENTIALS',
      billingMode: 'STRIPE',
      country: 'NL',
      vatNumber: 'NL123456789B01',
      trialEndsAt: new Date(Date.now() + 86_400_000),
      subscription: null,
      ...overrides,
    });

    it('returns the approved number when the approval has a date', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({ reverseChargeApprovedVat: 'NL123456789B01', reverseChargeApprovedAt: new Date() }),
      );

      const info = await service.getBillingInfo('coop_1');
      expect(info.billingDetails.reverseChargeApprovedVat).toBe('NL123456789B01');
    });

    it('returns null without an approval date', async () => {
      prisma.coop.findUnique.mockResolvedValue(
        coop({ reverseChargeApprovedVat: 'NL123456789B01', reverseChargeApprovedAt: null }),
      );

      const info = await service.getBillingInfo('coop_1');
      expect(info.billingDetails.reverseChargeApprovedVat).toBeNull();
    });
  });
});
