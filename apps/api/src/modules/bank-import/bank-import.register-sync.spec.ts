// documents.service (pulled in via registrations.service) imports ESM-only @react-pdf.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { Test } from '@nestjs/testing';
import { generateOgmCode } from '@opencoop/shared';
import { BankImportService } from './bank-import.service';
import { BankMatchingService } from './bank-matching.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { ShareholderStatusService } from '../shareholder-status/shareholder-status.service';
import { PaymentsService } from '../payments/payments.service';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { OgmService } from '../ogm/ogm.service';
import { RegisterSyncService } from '../register/register-sync.service';
import { PlanLimitsService } from '../billing/plan-limits.service';

/**
 * Bulk bank paths with the real BankImportService, BankMatchingService, PaymentsService
 * and OgmService over an in-memory Prisma stub. The register sync is a spy: a bulk path
 * must call it once, after the loop, with every affected member, and never per row.
 */
describe('bank bulk paths sync the register once per run', () => {
  const COOP = 'coop-1';
  const USER = 'user-1';
  const N = 4;

  let service: BankImportService;
  let registerSync: { syncAfterOperation: jest.Mock };
  let order: string[];
  let registrations: Array<{
    id: string;
    coopId: string;
    shareholderId: string;
    status: string;
    totalAmount: number;
    ogmCode: string;
    payments: Array<{
      id: string;
      amount: number;
      bankDate: Date;
      bankTransactionId: string | null;
    }>;
  }>;
  let bankRows: Array<Record<string, any>>;

  beforeEach(async () => {
    order = [];
    bankRows = [];
    registrations = Array.from({ length: N }, (_, i) => ({
      id: `reg-${i}`,
      coopId: COOP,
      shareholderId: `sh-${i}`,
      status: 'PENDING_PAYMENT',
      totalAmount: 100,
      ogmCode: generateOgmCode('001', 10 + i),
      payments: [],
    }));
    const byId = (id: string) => registrations.find((r) => r.id === id) ?? null;
    let paymentCount = 0;

    const prisma: any = {
      bankImport: {
        create: jest.fn().mockResolvedValue({ id: 'imp-1' }),
        update: jest.fn().mockResolvedValue({ id: 'imp-1' }),
      },
      bankTransaction: {
        findMany: jest.fn(async ({ where }: any) =>
          where.matchStatus ? bankRows.filter((row) => row.matchStatus === where.matchStatus) : [],
        ),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `btx-${bankRows.length + 1}`, ...data };
          bankRows.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = bankRows.find((r) => r.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      // Targets are copies, as Prisma returns them: the matcher's cache must not alias rows.
      registration: {
        findMany: jest.fn(async ({ where }: any) =>
          registrations
            .filter((r) => where.ogmCode.in.includes(r.ogmCode))
            .map((r) => ({ ...r, payments: [...r.payments] })),
        ),
        findFirst: jest.fn(async ({ where }: any) => {
          const r = registrations.find((candidate) => candidate.ogmCode === where.ogmCode);
          return r ? { ...r, payments: [...r.payments] } : null;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const r = byId(where.id);
          return (
            r && { ...r, payments: [...r.payments], shareholder: { firstName: 'T', lastName: 'L' } }
          );
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const r = byId(where.id);
          if (r) Object.assign(r, data);
          return r;
        }),
      },
      payment: {
        findMany: jest.fn(async ({ where }: any) =>
          (byId(where.registrationId)?.payments ?? []).filter((p) => p.bankTransactionId === null),
        ),
        create: jest.fn(async ({ data }: any) => {
          paymentCount += 1;
          const payment = { id: `pay-${paymentCount}`, ...data };
          byId(data.registrationId)?.payments.push(payment);
          order.push(`payment:${data.registrationId}`);
          return payment;
        }),
      },
      chargeCard: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn() },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    prisma.chargeCard.findFirst.mockResolvedValue(null);

    registerSync = {
      syncAfterOperation: jest.fn(async (_coopId: string, ids: string[]) => {
        order.push(`sync:${ids.join(',')}`);
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        {
          provide: PlanLimitsService,
          useValue: { assertFeature: jest.fn(), assertCanAddShareClasses: jest.fn() },
        },
        BankImportService,
        BankMatchingService,
        PaymentsService,
        OgmService,
        { provide: PrismaService, useValue: prisma },
        { provide: RegisterSyncService, useValue: registerSync },
        {
          provide: RegistrationsService,
          useValue: { onRegistrationCompleted: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: ShareholderStatusService,
          useValue: { recompute: jest.fn(), recomputeMany: jest.fn() },
        },
        {
          provide: AdminNotificationsService,
          useValue: { notifyAdminsOnEvent: jest.fn().mockResolvedValue(undefined) },
        },
      ],
    }).compile();
    service = moduleRef.get(BankImportService);
  });

  const allMembers = () => registrations.map((r) => r.shareholderId);

  it('a CSV import with N matched rows calls the register sync once, after the last row', async () => {
    const lines = [
      'date;amount;counterparty;reference',
      ...registrations.map((r, i) => `2026-11-${String(10 + i)};100;Lid ${i};${r.ogmCode}`),
      '2026-11-20;-30;Supplier;invoice',
      '2026-11-21;55;Someone;no ogm here',
    ];

    await service.importCsv(COOP, USER, 'bank.csv', Buffer.from(lines.join('\n'), 'utf-8'));

    expect(registrations.every((r) => r.payments.length === 1)).toBe(true);
    expect(registerSync.syncAfterOperation).toHaveBeenCalledTimes(1);
    expect(registerSync.syncAfterOperation).toHaveBeenCalledWith(COOP, allMembers());
    expect(order[order.length - 1]).toBe(`sync:${allMembers().join(',')}`);
  });

  it('a CSV import with no booked payment does not call the register sync', async () => {
    const lines = ['date;amount;counterparty;reference', '2026-11-21;55;Someone;no ogm here'];

    await service.importCsv(COOP, USER, 'bank.csv', Buffer.from(lines.join('\n'), 'utf-8'));

    expect(registerSync.syncAfterOperation).not.toHaveBeenCalled();
  });

  it('a re-match over N unmatched rows calls the register sync once with every member', async () => {
    registrations.forEach((r, i) =>
      bankRows.push({
        id: `btx-${i + 1}`,
        coopId: COOP,
        date: new Date(`2026-11-1${i}T00:00:00.000Z`),
        amount: 100,
        referenceText: r.ogmCode,
        ogmCode: r.ogmCode,
        matchStatus: 'UNMATCHED',
      }),
    );

    const result = await service.rematch(COOP, USER);

    expect(result).toMatchObject({ checked: N, createdPayments: N, stillUnmatched: 0 });
    expect(registerSync.syncAfterOperation).toHaveBeenCalledTimes(1);
    expect(registerSync.syncAfterOperation).toHaveBeenCalledWith(COOP, allMembers());
    expect(order[order.length - 1]).toBe(`sync:${allMembers().join(',')}`);
  });

  it('still syncs the members booked so far when a later row fails', async () => {
    const lines = [
      'date;amount;counterparty;reference',
      ...registrations.map((r, i) => `2026-11-${String(10 + i)};100;Lid ${i};${r.ogmCode}`),
    ];
    const matching = (service as any).bankMatchingService as BankMatchingService;
    const real = matching.matchTransaction.bind(matching);
    let calls = 0;
    jest.spyOn(matching, 'matchTransaction').mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 3) throw new Error('database went away');
      return real(...args);
    });

    await expect(
      service.importCsv(COOP, USER, 'bank.csv', Buffer.from(lines.join('\n'), 'utf-8')),
    ).rejects.toThrow('database went away');

    expect(registerSync.syncAfterOperation).toHaveBeenCalledTimes(1);
    expect(registerSync.syncAfterOperation).toHaveBeenCalledWith(COOP, ['sh-0', 'sh-1']);
  });
});
