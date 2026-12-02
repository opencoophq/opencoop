import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { AppUrlService } from '../../common/urls/app-url.service';

/** #366: a system admin approves reverse charge for one exact VAT number. */
describe('BillingService reverse-charge approval (#366)', () => {
  const prisma = {
    coop: { findUnique: jest.fn(), update: jest.fn() },
  };
  const vies = { check: jest.fn() };
  const service = new BillingService(
    prisma as any,
    {} as any,
    new AppUrlService(),
    vies as any,
    {} as any,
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
    prisma.coop.findUnique.mockResolvedValue({ id: 'coop_1' });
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
    });
  });

  describe('revokeReverseCharge', () => {
    it('clears the approval and keeps the request', async () => {
      await service.revokeReverseCharge('coop_1');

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

      await expect(service.revokeReverseCharge('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.coop.update).not.toHaveBeenCalled();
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
