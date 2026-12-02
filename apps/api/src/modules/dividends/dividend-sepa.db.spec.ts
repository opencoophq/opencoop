import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { createTestCoop, createTestPrisma, describeDb } from '../../test-utils/test-db';
import { DividendSepaService } from './dividend-sepa.service';

describeDb('DividendSepaService (database): tenant isolation', () => {
  let prisma: PrismaClient;
  let service: DividendSepaService;
  const coopIds: string[] = [];
  let coopA: string;
  let coopB: string;
  let periodA: string;
  let periodB: string;

  async function setup(iban: string, memberIban: string, net: number) {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    await prisma.coop.update({
      where: { id: coop.id },
      data: { dividendSepaExportEnabled: true, bankIban: iban, bankBic: 'GKCCBEBB' },
    });
    const sh = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: 'Db',
        lastName: 'Test',
        bankIban: memberIban,
      },
    });
    const period = await prisma.dividendPeriod.create({
      data: {
        coopId: coop.id,
        year: 2025,
        status: 'CALCULATED',
        dividendRate: 0.02,
        exDividendDate: new Date('2025-12-31T00:00:00.000Z'),
      },
    });
    await prisma.dividendPayout.create({
      data: {
        dividendPeriodId: period.id,
        shareholderId: sh.id,
        grossAmount: net,
        withholdingTax: 0,
        netAmount: net,
      },
    });
    return { coopId: coop.id, periodId: period.id, shareholderId: sh.id };
  }

  beforeAll(async () => {
    prisma = createTestPrisma();
    const db = prisma as unknown as PrismaService;
    service = new DividendSepaService(db, new AuditService(db));
    const a = await setup('BE68539007547034', 'NL91ABNA0417164300', 10);
    const b = await setup('BE71096123456769', 'DE89370400440532013000', 20);
    coopA = a.coopId;
    coopB = b.coopId;
    periodA = a.periodId;
    periodB = b.periodId;
    // A payout row in coop A's period that points at coop B's member must not leak.
    await prisma.dividendPayout.create({
      data: {
        dividendPeriodId: periodA,
        shareholderId: b.shareholderId,
        grossAmount: 30,
        withholdingTax: 0,
        netAmount: 30,
      },
    });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { coopId: { in: coopIds } } });
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  it('reads its own period', async () => {
    const summary = await service.getSummary(coopA, periodA, true);
    expect(summary).toMatchObject({ includedCount: 1, includedTotal: 10, excludedCount: 0 });
    const { xml } = await service.buildFile(coopA, periodA, {});
    expect(xml).toContain('NL91ABNA0417164300');
    expect(xml).not.toContain('DE89370400440532013000');
    expect(xml).toContain('<CtrlSum>10.00</CtrlSum>');
  });

  it("cannot read another coop's period through any method", async () => {
    await expect(service.getSummary(coopA, periodB, true)).rejects.toThrow(NotFoundException);
    await expect(service.buildFile(coopA, periodB, {})).rejects.toThrow(NotFoundException);
    await expect(service.buildExcludedCsv(coopA, periodB)).rejects.toThrow(NotFoundException);
  });

  it('writes the audit entry under the caller coop, without IBANs', async () => {
    const entries = await prisma.auditLog.findMany({
      where: { coopId: coopA, entity: 'DividendPeriod', action: 'EXPORT' },
    });
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries[0].changes)).not.toMatch(/NL91|BE68|DE89/);
    expect(await prisma.auditLog.count({ where: { coopId: coopB } })).toBe(0);
  });

  it('lists the earlier export in its own summary only', async () => {
    const own = await service.getSummary(coopA, periodA, true);
    expect(own.previousExports).toHaveLength(1);
    expect(own.previousExports[0]).toMatchObject({ transactionCount: 1, total: 10 });
    expect(own.previousExports[0].msgId).toMatch(/^OCDIV-2025-[0-9a-f]{12}$/);
    expect(JSON.stringify(own.previousExports)).not.toMatch(/NL91|BE68|DE89/);
    expect((await service.getSummary(coopB, periodB, true)).previousExports).toEqual([]);
  });
});
