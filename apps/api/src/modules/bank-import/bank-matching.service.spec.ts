jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { Test } from '@nestjs/testing';
import { Prisma } from '@opencoop/database';
import { BankMatchingService } from './bank-matching.service';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { OgmService } from '../ogm/ogm.service';
import { ChargeCardTarget, RegistrationTarget } from '../ogm/payment-target';
import { generateOgmCode } from '@opencoop/shared';

describe('BankMatchingService', () => {
  let service: BankMatchingService;
  let prisma: any;
  let paymentsService: any;
  let ogmService: OgmService;
  const OGM = generateOgmCode('001', 42);

  const bankTransaction = {
    id: 'bank-tx-1',
    date: new Date('2026-01-15'),
    amount: 100,
    referenceText: OGM,
    ogmCode: null,
  };

  beforeEach(async () => {
    prisma = {
      registration: { findFirst: jest.fn() },
      payment: {
        findMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'pay-card' }),
      },
      bankTransaction: { update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      chargeCard: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({}),
      },
      // The card row lock in recordChargeCardPayment.
      $queryRaw: jest.fn().mockResolvedValue([{ status: 'REQUESTED' }]),
      $transaction: jest.fn((callback: (tx: any) => Promise<unknown>) => callback(prisma)),
    };
    paymentsService = { addPayment: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BankMatchingService,
        OgmService,
        { provide: PrismaService, useValue: prisma },
        { provide: PaymentsService, useValue: paymentsService },
      ],
    }).compile();
    service = moduleRef.get(BankMatchingService);
    ogmService = moduleRef.get(OgmService);
  });

  it('links the closest equal unlinked payment even when the registration is completed', async () => {
    prisma.registration.findFirst.mockResolvedValue({
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'COMPLETED',
      ogmCode: OGM,
    });
    prisma.payment.findMany.mockResolvedValue([
      { id: 'pay-far', amount: 100, bankDate: new Date('2026-01-01'), bankTransactionId: null },
      { id: 'pay-close', amount: 100, bankDate: new Date('2026-01-14'), bankTransactionId: null },
    ]);

    const result = await service.matchTransaction('coop-1', bankTransaction);

    expect(result).toEqual({
      status: 'AUTO_MATCHED',
      linkedExisting: true,
      createdPayment: false,
      paymentId: 'pay-close',
      targetKind: 'registration',
      targetId: 'reg-1',
    });
    expect(prisma.payment.updateMany).toHaveBeenCalledWith({
      where: { id: 'pay-close', bankTransactionId: null },
      data: { bankTransactionId: 'bank-tx-1', matchedAt: expect.any(Date) },
    });
    expect(prisma.bankTransaction.updateMany).toHaveBeenCalledWith({
      where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
      data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
    });
    expect(paymentsService.addPayment).not.toHaveBeenCalled();
  });

  it('leaves a completed registration unmatched when the unlinked payment amount differs', async () => {
    prisma.registration.findFirst.mockResolvedValue({
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'COMPLETED',
      ogmCode: OGM,
    });
    prisma.payment.findMany.mockResolvedValue([
      { id: 'pay-1', amount: 99.99, bankDate: new Date('2026-01-14'), bankTransactionId: null },
    ]);

    const result = await service.matchTransaction('coop-1', bankTransaction);

    expect(result).toEqual({
      status: 'UNMATCHED',
      linkedExisting: false,
      createdPayment: false,
      unmatchedReason: 'INELIGIBLE_STATUS',
      targetKind: 'registration',
      targetId: 'reg-1',
    });
    expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
  });

  it('creates a payment for an open registration when no equal unlinked payment exists', async () => {
    prisma.registration.findFirst.mockResolvedValue({
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'ACTIVE',
      ogmCode: OGM,
    });
    prisma.payment.findMany.mockResolvedValue([]);
    paymentsService.addPayment.mockResolvedValue({ id: 'pay-new' });

    const result = await service.matchTransaction('coop-1', bankTransaction, {
      matchedByUserId: 'user-1',
    });

    expect(result).toEqual({
      status: 'AUTO_MATCHED',
      linkedExisting: false,
      createdPayment: true,
      paymentId: 'pay-new',
      targetKind: 'registration',
      targetId: 'reg-1',
    });
    expect(paymentsService.addPayment).toHaveBeenCalledWith({
      registrationId: 'reg-1',
      coopId: 'coop-1',
      amount: 100,
      bankDate: bankTransaction.date,
      bankTransactionId: 'bank-tx-1',
      matchedByUserId: 'user-1',
    });
    expect(prisma.bankTransaction.updateMany).toHaveBeenCalledWith({
      where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
      data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
    });
    expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
  });
  it('leaves the row unmatched when a concurrent linker claimed the payment first', async () => {
    prisma.registration.findFirst.mockResolvedValue({
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'COMPLETED',
      ogmCode: OGM,
    });
    prisma.payment.findMany.mockResolvedValue([
      { id: 'pay-1', amount: 100, bankDate: new Date('2026-01-14'), bankTransactionId: null },
    ]);
    prisma.payment.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.matchTransaction('coop-1', bankTransaction);

    expect(result).toEqual({
      status: 'UNMATCHED',
      linkedExisting: false,
      createdPayment: false,
      unmatchedReason: 'CONFLICT',
      targetKind: 'registration',
      targetId: 'reg-1',
    });
    expect(paymentsService.addPayment).not.toHaveBeenCalled();
  });

  it('looks the OGM up through OgmService, within the coop', async () => {
    const resolve = jest.spyOn(ogmService, 'resolveOgmTarget');
    prisma.registration.findFirst.mockResolvedValue(null);

    const result = await service.matchTransaction('coop-1', bankTransaction);

    expect(result.status).toBe('UNMATCHED');
    expect(resolve).toHaveBeenCalledWith('coop-1', OGM);
  });

  describe('charge cards', () => {
    const cardRow = {
      id: 'card-1',
      coopId: 'coop-1',
      shareholderId: 'sh-1',
      status: 'REQUESTED',
      feeInclVat: new Prisma.Decimal('6.00'),
      ogmCode: OGM,
    };
    const cardTx = { ...bankTransaction, amount: 6 };

    beforeEach(() => {
      prisma.registration.findFirst.mockResolvedValue(null);
      prisma.chargeCard.findFirst.mockResolvedValue(cardRow);
      prisma.payment.findMany.mockResolvedValue([{ amount: 6 }]);
    });

    it('AUTO_MATCHES a payment of at least the fee and marks the card PAID', async () => {
      const result = await service.matchTransaction('coop-1', cardTx, {
        matchedByUserId: 'user-1',
      });

      expect(result).toEqual({
        status: 'AUTO_MATCHED',
        linkedExisting: false,
        createdPayment: true,
        paymentId: 'pay-card',
        targetKind: 'chargeCard',
        targetId: 'card-1',
      });
      expect(prisma.bankTransaction.updateMany).toHaveBeenCalledWith({
        where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
        data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
      });
      expect(prisma.payment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          chargeCardId: 'card-1',
          coopId: 'coop-1',
          amount: 6,
          bankTransactionId: 'bank-tx-1',
          matchedByUserId: 'user-1',
        }),
      });
      expect(prisma.chargeCard.updateMany).toHaveBeenCalledWith({
        where: { AND: [{ id: 'card-1' }, { status: 'REQUESTED' }] },
        data: { status: 'PAID', paidAt: expect.any(Date) },
      });
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
    });

    it('stays UNMATCHED when the locked card is no longer REQUESTED, and updates the cached target', async () => {
      prisma.$queryRaw.mockResolvedValue([{ status: 'CANCELLED' }]);
      const stale: ChargeCardTarget = {
        kind: 'chargeCard',
        id: 'card-1',
        coopId: 'coop-1',
        shareholderId: 'sh-1',
        status: 'REQUESTED',
        feeInclVat: 6,
        ogmCode: OGM,
      };

      const result = await service.matchTransaction('coop-1', cardTx, {
        matchedByUserId: 'user-1',
        targetOverride: stale,
      });

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'INELIGIBLE_STATUS',
        targetKind: 'chargeCard',
        targetId: 'card-1',
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
      expect(stale.status).toBe('CANCELLED');
    });

    it('leaves a short payment UNMATCHED', async () => {
      const result = await service.matchTransaction('coop-1', { ...cardTx, amount: 5 });

      expect(result.status).toBe('UNMATCHED');
      expect(prisma.payment.create).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    });

    it('leaves a payment for a CANCELLED card UNMATCHED', async () => {
      prisma.chargeCard.findFirst.mockResolvedValue({ ...cardRow, status: 'CANCELLED' });

      await expect(service.matchTransaction('coop-1', cardTx)).resolves.toMatchObject({
        status: 'UNMATCHED',
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('leaves a transfer for a card marked paid by hand UNMATCHED, with no second payment', async () => {
      prisma.chargeCard.findFirst.mockResolvedValue({ ...cardRow, status: 'PAID' });

      await expect(
        service.matchTransaction('coop-1', cardTx, { matchedByUserId: 'user-1' }),
      ).resolves.toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'INELIGIBLE_STATUS',
        targetKind: 'chargeCard',
        targetId: 'card-1',
      });
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('books nothing when auto-match is off (Ponto with autoMatchPayments = false)', async () => {
      await expect(
        service.matchTransaction('coop-1', cardTx, { allowCreate: false }),
      ).resolves.toMatchObject({
        status: 'UNMATCHED',
        unmatchedReason: 'AUTO_CREATE_DISABLED',
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('EXACT_REMAINING matches a transfer of exactly the fee', async () => {
      const result = await service.matchTransaction('coop-1', cardTx, { rule: 'EXACT_REMAINING' });

      expect(result).toMatchObject({
        status: 'AUTO_MATCHED',
        createdPayment: true,
        paymentId: 'pay-card',
        targetKind: 'chargeCard',
        targetId: 'card-1',
      });
    });

    it.each([
      ['overpayment', 7],
      ['underpayment', 5.99],
    ])('EXACT_REMAINING leaves an %s UNMATCHED with AMOUNT_MISMATCH', async (_label, amount) => {
      const result = await service.matchTransaction(
        'coop-1',
        { ...cardTx, amount },
        { rule: 'EXACT_REMAINING' },
      );

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'AMOUNT_MISMATCH',
        targetKind: 'chargeCard',
        targetId: 'card-1',
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    });

    it('ANY_AMOUNT still books an overpayment on the card', async () => {
      const result = await service.matchTransaction(
        'coop-1',
        { ...cardTx, amount: 7 },
        { rule: 'ANY_AMOUNT' },
      );

      expect(result).toMatchObject({ status: 'AUTO_MATCHED', createdPayment: true });
      expect(prisma.payment.create).toHaveBeenCalledTimes(1);
    });

    it('ANY_AMOUNT leaves a short payment UNMATCHED with AMOUNT_MISMATCH', async () => {
      const result = await service.matchTransaction('coop-1', { ...cardTx, amount: 5 });

      expect(result.unmatchedReason).toBe('AMOUNT_MISMATCH');
    });

    it('EXACT_REMAINING leaves a card that is not REQUESTED UNMATCHED with INELIGIBLE_STATUS', async () => {
      prisma.chargeCard.findFirst.mockResolvedValue({ ...cardRow, status: 'PAID' });

      const result = await service.matchTransaction('coop-1', cardTx, { rule: 'EXACT_REMAINING' });

      expect(result).toMatchObject({ status: 'UNMATCHED', unmatchedReason: 'INELIGIBLE_STATUS' });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('returns CONFLICT when another linker claimed the bank row first', async () => {
      prisma.bankTransaction.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.matchTransaction('coop-1', cardTx, { rule: 'EXACT_REMAINING' });

      expect(result).toMatchObject({ status: 'UNMATCHED', unmatchedReason: 'CONFLICT' });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('second transfer for a paid card stays UNMATCHED', async () => {
      // The CSV import hands the same cached target to every row of the file.
      const cached: ChargeCardTarget = {
        kind: 'chargeCard',
        id: 'card-1',
        coopId: 'coop-1',
        shareholderId: 'sh-1',
        status: 'REQUESTED',
        feeInclVat: 6,
        ogmCode: OGM,
      };

      const options = { matchedByUserId: 'user-1', targetOverride: cached };
      const first = await service.matchTransaction('coop-1', cardTx, options);
      const second = await service.matchTransaction(
        'coop-1',
        { ...cardTx, id: 'bank-tx-2' },
        options,
      );

      expect(first.status).toBe('AUTO_MATCHED');
      expect(second.status).toBe('UNMATCHED');
      expect(prisma.payment.create).toHaveBeenCalledTimes(1);
      expect(cached.status).toBe('PAID');
    });
  });

  describe('unmatched reasons', () => {
    it.each([[-100], [0], [Number.NaN], ['abc']])('NOT_INCOMING for amount %p', async (amount) => {
      const resolve = jest.spyOn(ogmService, 'resolveOgmTarget');

      const result = await service.matchTransaction('coop-1', { ...bankTransaction, amount });

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'NOT_INCOMING',
      });
      expect(resolve).not.toHaveBeenCalled();
    });

    it('NO_OGM when the row carries no structured communication', async () => {
      const resolve = jest.spyOn(ogmService, 'resolveOgmTarget');

      const result = await service.matchTransaction('coop-1', {
        ...bankTransaction,
        referenceText: 'gift for the coop',
        ogmCode: null,
      });

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'NO_OGM',
      });
      expect(resolve).not.toHaveBeenCalled();
    });

    it('OGM_NOT_FOUND when no registration or card holds the OGM', async () => {
      prisma.registration.findFirst.mockResolvedValue(null);

      const result = await service.matchTransaction('coop-1', bankTransaction, {
        rule: 'EXACT_REMAINING',
      });

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'OGM_NOT_FOUND',
      });
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
    });
  });

  describe('tenant isolation', () => {
    it('does not match an OGM that exists only in another coop', async () => {
      const resolve = jest.spyOn(ogmService, 'resolveOgmTarget');
      const foreign = {
        id: 'reg-B',
        coopId: 'coop-B',
        status: 'PENDING_PAYMENT',
        totalAmount: 100,
        ogmCode: OGM,
        payments: [],
      };
      prisma.registration.findFirst.mockImplementation(({ where }: any) =>
        where.coopId === 'coop-B' && where.ogmCode === OGM ? foreign : null,
      );
      prisma.chargeCard.findFirst.mockImplementation(() => null);

      for (const rule of ['ANY_AMOUNT', 'EXACT_REMAINING'] as const) {
        const result = await service.matchTransaction('coop-A', bankTransaction, { rule });
        expect(result).toEqual({
          status: 'UNMATCHED',
          linkedExisting: false,
          createdPayment: false,
          unmatchedReason: 'OGM_NOT_FOUND',
        });
      }
      expect(resolve).toHaveBeenCalledWith('coop-A', OGM);
      expect(resolve).not.toHaveBeenCalledWith('coop-B', expect.anything());
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a registration target that belongs to another coop', async () => {
      const foreign: RegistrationTarget = {
        kind: 'registration',
        id: 'reg-B',
        coopId: 'coop-B',
        status: 'PENDING_PAYMENT',
        totalAmount: 100,
        ogmCode: OGM,
        payments: [
          { id: 'pay-B', amount: 100, bankDate: new Date('2026-01-14'), bankTransactionId: null },
        ],
      };

      const result = await service.matchTransaction('coop-A', bankTransaction, {
        targetOverride: foreign,
      });

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'OGM_NOT_FOUND',
      });
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
    });

    it('refuses a charge card target that belongs to another coop', async () => {
      const foreign: ChargeCardTarget = {
        kind: 'chargeCard',
        id: 'card-B',
        coopId: 'coop-B',
        shareholderId: 'sh-B',
        status: 'REQUESTED',
        feeInclVat: 100,
        ogmCode: OGM,
      };

      const result = await service.matchTransaction('coop-A', bankTransaction, {
        targetOverride: foreign,
      });

      expect(result.status).toBe('UNMATCHED');
      expect(result.unmatchedReason).toBe('OGM_NOT_FOUND');
      expect(prisma.payment.create).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('EXACT_REMAINING on a registration', () => {
    const exact = { rule: 'EXACT_REMAINING' as const, matchedByUserId: 'user-1' };
    const registrationRow = (overrides: Record<string, unknown> = {}) => ({
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'PENDING_PAYMENT',
      totalAmount: new Prisma.Decimal('100.00'),
      ogmCode: OGM,
      payments: [],
      ...overrides,
    });

    beforeEach(() => {
      paymentsService.addPayment.mockResolvedValue({ id: 'pay-new' });
    });

    const expectNothingBooked = () => {
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
      expect(prisma.bankTransaction.updateMany).not.toHaveBeenCalled();
    };

    it('creates a payment on a fresh PENDING_PAYMENT registration paid in full', async () => {
      prisma.registration.findFirst.mockResolvedValue(registrationRow());

      const result = await service.matchTransaction('coop-1', bankTransaction, exact);

      expect(result).toEqual({
        status: 'AUTO_MATCHED',
        linkedExisting: false,
        createdPayment: true,
        paymentId: 'pay-new',
        targetKind: 'registration',
        targetId: 'reg-1',
      });
      expect(paymentsService.addPayment).toHaveBeenCalledWith({
        registrationId: 'reg-1',
        coopId: 'coop-1',
        amount: 100,
        bankDate: bankTransaction.date,
        bankTransactionId: 'bank-tx-1',
        matchedByUserId: 'user-1',
      });
      expect(prisma.bankTransaction.updateMany).toHaveBeenCalledWith({
        where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
        data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
      });
    });

    it('creates a payment for the exact remainder of an ACTIVE registration, counting linked and unlinked payments', async () => {
      prisma.registration.findFirst.mockResolvedValue(
        registrationRow({
          status: 'ACTIVE',
          totalAmount: new Prisma.Decimal('250.00'),
          payments: [
            {
              id: 'p1',
              amount: new Prisma.Decimal('100.10'),
              bankDate: new Date('2026-01-01'),
              bankTransactionId: 'other-bank',
            },
            {
              id: 'p2',
              amount: new Prisma.Decimal('49.90'),
              bankDate: new Date('2026-01-02'),
              bankTransactionId: null,
            },
          ],
        }),
      );

      const result = await service.matchTransaction(
        'coop-1',
        { ...bankTransaction, amount: '100.00' },
        exact,
      );

      expect(result).toMatchObject({
        status: 'AUTO_MATCHED',
        createdPayment: true,
        paymentId: 'pay-new',
      });
      expect(paymentsService.addPayment).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 100 }),
      );
    });

    it('compares in cents, not floats', async () => {
      // 0.30 - 0.10 is 0.19999999999999998 in floating point.
      prisma.registration.findFirst.mockResolvedValue(
        registrationRow({
          status: 'ACTIVE',
          totalAmount: new Prisma.Decimal('0.30'),
          payments: [
            {
              id: 'p1',
              amount: 0.1,
              bankDate: new Date('2026-01-01'),
              bankTransactionId: 'other-bank',
            },
          ],
        }),
      );

      const result = await service.matchTransaction(
        'coop-1',
        { ...bankTransaction, amount: 0.2 },
        exact,
      );

      expect(result.status).toBe('AUTO_MATCHED');
    });

    it('loads all payments coop-scoped when the target has none loaded', async () => {
      const { payments: _omit, ...row } = registrationRow({ status: 'ACTIVE' });
      prisma.registration.findFirst.mockResolvedValue(row);
      prisma.payment.findMany.mockResolvedValue([
        { id: 'p1', amount: 40, bankDate: new Date('2026-01-01'), bankTransactionId: 'other-bank' },
      ]);

      const result = await service.matchTransaction(
        'coop-1',
        { ...bankTransaction, amount: 60 },
        exact,
      );

      expect(prisma.payment.findMany).toHaveBeenCalledWith({
        where: { registrationId: 'reg-1', coopId: 'coop-1' },
        select: { id: true, amount: true, bankDate: true, bankTransactionId: true },
      });
      expect(result).toMatchObject({ status: 'AUTO_MATCHED', createdPayment: true });
    });

    it.each([
      ['underpayment', 99.99],
      ['overpayment', 100.01],
    ])('leaves an %s UNMATCHED with AMOUNT_MISMATCH', async (_label, amount) => {
      prisma.registration.findFirst.mockResolvedValue(registrationRow());

      const result = await service.matchTransaction(
        'coop-1',
        { ...bankTransaction, amount },
        exact,
      );

      expect(result).toEqual({
        status: 'UNMATCHED',
        linkedExisting: false,
        createdPayment: false,
        unmatchedReason: 'AMOUNT_MISMATCH',
        targetKind: 'registration',
        targetId: 'reg-1',
      });
      expectNothingBooked();
    });

    it.each([[null], [undefined], ['not-a-number']])(
      'leaves the row UNMATCHED when totalAmount is %p',
      async (totalAmount) => {
        prisma.registration.findFirst.mockResolvedValue(registrationRow({ totalAmount }));

        const result = await service.matchTransaction('coop-1', bankTransaction, exact);

        expect(result).toMatchObject({ status: 'UNMATCHED', unmatchedReason: 'AMOUNT_MISMATCH' });
        expectNothingBooked();
      },
    );

    it('still links an existing equal unlinked payment', async () => {
      prisma.registration.findFirst.mockResolvedValue(
        registrationRow({
          payments: [
            { id: 'pay-1', amount: 100, bankDate: new Date('2026-01-14'), bankTransactionId: null },
          ],
        }),
      );

      const result = await service.matchTransaction('coop-1', bankTransaction, exact);

      expect(result).toEqual({
        status: 'AUTO_MATCHED',
        linkedExisting: true,
        createdPayment: false,
        paymentId: 'pay-1',
        targetKind: 'registration',
        targetId: 'reg-1',
      });
      expect(paymentsService.addPayment).not.toHaveBeenCalled();
    });

    it.each([['COMPLETED'], ['CANCELLED']])(
      'leaves a %s registration UNMATCHED with INELIGIBLE_STATUS',
      async (status) => {
        prisma.registration.findFirst.mockResolvedValue(registrationRow({ status }));

        const result = await service.matchTransaction('coop-1', bankTransaction, exact);

        expect(result).toMatchObject({ status: 'UNMATCHED', unmatchedReason: 'INELIGIBLE_STATUS' });
        expectNothingBooked();
      },
    );

    it('creates nothing when allowCreate is false', async () => {
      prisma.registration.findFirst.mockResolvedValue(registrationRow());

      const result = await service.matchTransaction('coop-1', bankTransaction, {
        ...exact,
        allowCreate: false,
      });

      expect(result).toMatchObject({
        status: 'UNMATCHED',
        unmatchedReason: 'AUTO_CREATE_DISABLED',
      });
      expectNothingBooked();
    });
  });

  describe('ANY_AMOUNT on a registration (CSV import and rematch default)', () => {
    it.each([[undefined], ['ANY_AMOUNT' as const]])(
      'creates a payment of any amount (rule %p)',
      async (rule) => {
        prisma.registration.findFirst.mockResolvedValue({
          id: 'reg-1',
          coopId: 'coop-1',
          status: 'PENDING_PAYMENT',
          totalAmount: new Prisma.Decimal('100.00'),
          ogmCode: OGM,
          payments: [],
        });
        paymentsService.addPayment.mockResolvedValue({ id: 'pay-new' });

        const result = await service.matchTransaction(
          'coop-1',
          { ...bankTransaction, amount: 37.5 },
          rule ? { rule } : undefined,
        );

        expect(result).toMatchObject({
          status: 'AUTO_MATCHED',
          createdPayment: true,
          paymentId: 'pay-new',
        });
        expect(paymentsService.addPayment).toHaveBeenCalledWith(
          expect.objectContaining({ amount: 37.5 }),
        );
      },
    );
  });
  describe('claiming the bank row before creating a payment', () => {
    const openRegistration = {
      id: 'reg-1',
      coopId: 'coop-1',
      status: 'ACTIVE',
      ogmCode: OGM,
    };

    beforeEach(() => {
      prisma.registration.findFirst.mockResolvedValue(openRegistration);
      prisma.payment.findMany.mockResolvedValue([]);
    });

    it.each([['ANY_AMOUNT' as const], ['EXACT_REMAINING' as const]])(
      'does not flip a row that is no longer UNMATCHED (e.g. IGNORED) and books nothing (%s)',
      async (rule) => {
        prisma.registration.findFirst.mockResolvedValue({
          ...openRegistration,
          totalAmount: new Prisma.Decimal('100.00'),
        });
        prisma.bankTransaction.updateMany.mockResolvedValue({ count: 0 });

        const result = await service.matchTransaction('coop-1', bankTransaction, { rule });

        expect(result).toEqual({
          status: 'UNMATCHED',
          linkedExisting: false,
          createdPayment: false,
          unmatchedReason: 'CONFLICT',
          targetKind: 'registration',
          targetId: 'reg-1',
        });
        expect(prisma.bankTransaction.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.bankTransaction.updateMany).toHaveBeenCalledWith({
          where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
          data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
        });
        expect(paymentsService.addPayment).not.toHaveBeenCalled();
        expect(prisma.bankTransaction.update).not.toHaveBeenCalled();
      },
    );

    it('claims the row before addPayment', async () => {
      const order: string[] = [];
      prisma.bankTransaction.updateMany.mockImplementation(async () => {
        order.push('claim');
        return { count: 1 };
      });
      paymentsService.addPayment.mockImplementation(async () => {
        order.push('addPayment');
        return { id: 'pay-new' };
      });

      await service.matchTransaction('coop-1', bankTransaction);

      expect(order).toEqual(['claim', 'addPayment']);
    });

    it('sets the row back to UNMATCHED and rethrows when addPayment fails', async () => {
      const failure = new Error('payment insert failed');
      paymentsService.addPayment.mockRejectedValue(failure);

      await expect(service.matchTransaction('coop-1', bankTransaction)).rejects.toBe(failure);

      expect(prisma.bankTransaction.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'bank-tx-1', matchStatus: 'UNMATCHED' },
        data: { matchStatus: 'AUTO_MATCHED', ogmCode: OGM },
      });
      expect(prisma.bankTransaction.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 'bank-tx-1', matchStatus: 'AUTO_MATCHED', matchedPayment: { is: null } },
        data: { matchStatus: 'UNMATCHED' },
      });
    });
  });
});
