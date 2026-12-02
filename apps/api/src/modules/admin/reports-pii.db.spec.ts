jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import { maskDividendPeriodPII } from '../../common/utils/mask-pii';
import { AuditService } from '../audit/audit.service';
import { DividendsService } from '../dividends/dividends.service';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { RegisterSyncService } from '../register/register-sync.service';
import { ReportsService } from './reports.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  describeDb,
} from '../../test-utils/test-db';

/**
 * Capital statement, dividend summary and dividend period detail against a real
 * database: names hidden without canViewPII, and never another coop's members.
 */
describeDb('Member names in capital statement and dividends (database)', () => {
  let prisma: PrismaClient;
  let reports: ReportsService;
  let dividends: DividendsService;

  const YEAR = 2026;
  const FROM = `${YEAR}-01-01`;
  const TO = `${YEAR}-12-31`;

  async function seedCoop(member: {
    firstName: string;
    lastName: string;
    email: string;
    memberNumber: number;
  }) {
    const coop = await createTestCoop(prisma);
    const shareClass = await createTestShareClass(prisma, coop.id);
    const shareholder = await prisma.shareholder.create({
      data: { coopId: coop.id, type: 'INDIVIDUAL', status: 'ACTIVE', ...member },
    });
    const registration = await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: shareholder.id,
        shareClassId: shareClass.id,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 3,
        pricePerShare: 10,
        totalAmount: 30,
        registerDate: new Date(`${YEAR}-03-01T10:00:00Z`),
        createdAt: new Date(`${YEAR}-03-01T10:00:00Z`),
      },
    });
    await prisma.payment.create({
      data: {
        coopId: coop.id,
        registrationId: registration.id,
        amount: 30,
        bankDate: new Date(`${YEAR}-03-01T10:00:00Z`),
      },
    });
    const period = await prisma.dividendPeriod.create({
      data: {
        coopId: coop.id,
        year: YEAR,
        name: `Dividend ${YEAR}`,
        status: 'CALCULATED',
        dividendRate: 0.02,
        exDividendDate: new Date(`${YEAR}-12-31T00:00:00Z`),
        payouts: {
          create: {
            shareholderId: shareholder.id,
            grossAmount: 0.6,
            withholdingTax: 0.18,
            netAmount: 0.42,
            calculationDetails: [{ quantity: 3 }],
          },
        },
      },
    });
    return { coop, shareholder, period };
  }

  let a: Awaited<ReturnType<typeof seedCoop>>;
  let b: Awaited<ReturnType<typeof seedCoop>>;
  const PII_A = /Annelies|Verbeke|annelies@dbtest\.invalid/;
  const PII_B = /Bertrand|Wouters|bertrand@dbtest\.invalid/;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    const holdings = new HoldingsAsOfService(prisma as any);
    reports = new ReportsService(prisma as any, holdings);
    dividends = new DividendsService(
      prisma as any,
      new AuditService(prisma as any),
      holdings,
      new RegisterSyncService(prisma as any, holdings),
    );
    a = await seedCoop({
      firstName: 'Annelies',
      lastName: 'Verbeke',
      email: 'annelies@dbtest.invalid',
      memberNumber: 41,
    });
    b = await seedCoop({
      firstName: 'Bertrand',
      lastName: 'Wouters',
      email: 'bertrand@dbtest.invalid',
      memberNumber: 42,
    });
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  // The reports label by member number (as the register does). The dividend
  // period detail and payout CSV use maskShareholderPII, which labels by id suffix.
  const reportLabelA = 'Aandeelhouder #41';
  const labelA = () => `Aandeelhouder #${a.shareholder.id.slice(-4)}`;

  describe('capital statement', () => {
    it('shows the member name with canViewPII, and only members of the coop', async () => {
      const data = await reports.getCapitalStatement(a.coop.id, FROM, TO, true);

      expect(data.movements.map((m) => m.shareholderName)).toEqual(['Annelies Verbeke']);
      expect(data.closingBalance).toBe(30);
      expect(JSON.stringify(data)).not.toMatch(PII_B);
    });

    it('hides the member name without canViewPII and keeps the figures', async () => {
      const data = await reports.getCapitalStatement(a.coop.id, FROM, TO, false);

      expect(data.movements).toEqual([
        expect.objectContaining({ shareholderName: reportLabelA, quantity: 3, amount: 30 }),
      ]);
      expect(data.closingBalance).toBe(30);
      expect(JSON.stringify(data)).not.toMatch(PII_A);
      expect(JSON.stringify(data)).not.toMatch(PII_B);
    });

    it('masks the CSV export without canViewPII', async () => {
      const { csv } = await reports.exportReport(
        a.coop.id,
        'capital-statement',
        { from: FROM, to: TO },
        false,
      );

      expect(csv).toContain(reportLabelA);
      expect(csv).not.toMatch(PII_A);
      expect(csv).not.toMatch(PII_B);
    });
  });

  describe('dividend summary', () => {
    it('shows the member name with canViewPII, and only payouts of the coop', async () => {
      const data = await reports.getDividendSummary(a.coop.id, YEAR, true);

      expect(data!.payouts.map((p) => p.shareholderName)).toEqual(['Annelies Verbeke']);
      expect(JSON.stringify(data)).not.toMatch(PII_B);
    });

    it('hides the member name without canViewPII and keeps the amounts', async () => {
      const data = await reports.getDividendSummary(a.coop.id, YEAR, false);

      expect(data!.payouts).toEqual([
        {
          shareholderName: reportLabelA,
          shareCount: 3,
          grossAmount: 0.6,
          withholdingTax: 0.18,
          netAmount: 0.42,
        },
      ]);
      expect(JSON.stringify(data)).not.toMatch(PII_A);
    });

    it('masks the CSV export without canViewPII', async () => {
      const { csv } = await reports.exportReport(
        a.coop.id,
        'dividend-summary',
        { year: String(YEAR) },
        false,
      );

      expect(csv).toContain(reportLabelA);
      expect(csv).not.toMatch(PII_A);
      expect(csv).not.toMatch(PII_B);
    });
  });

  describe('dividend period detail (GET dividends/:id) and payout CSV', () => {
    it('shows name and email with canViewPII', async () => {
      const period = await dividends.findById(a.period.id, a.coop.id);

      expect(period.payouts[0].shareholder).toEqual(
        expect.objectContaining({
          id: a.shareholder.id,
          firstName: 'Annelies',
          lastName: 'Verbeke',
          email: 'annelies@dbtest.invalid',
        }),
      );
    });

    it('hides name and email without canViewPII and keeps id and amounts', async () => {
      const period = maskDividendPeriodPII(await dividends.findById(a.period.id, a.coop.id));

      expect(period.payouts[0]).toEqual(
        expect.objectContaining({
          shares: 3,
          grossAmount: 0.6,
          taxAmount: 0.18,
          netAmount: 0.42,
          shareholder: expect.objectContaining({
            id: a.shareholder.id,
            firstName: labelA(),
            lastName: '',
            email: '***',
          }),
        }),
      );
      expect(JSON.stringify(period)).not.toMatch(PII_A);
    });

    it("answers 404 for another coop's period", async () => {
      await expect(dividends.findById(b.period.id, a.coop.id)).rejects.toThrow(NotFoundException);
      await expect(dividends.exportToCsv(b.period.id, a.coop.id, true)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('masks the payout CSV without canViewPII', async () => {
      const csv = await dividends.exportToCsv(a.period.id, a.coop.id, false);

      expect(csv).toContain(a.shareholder.id);
      expect(csv).toContain(labelA());
      expect(csv).toContain(';***;');
      expect(csv).not.toMatch(PII_A);
    });

    it('keeps name and email in the payout CSV with canViewPII', async () => {
      const csv = await dividends.exportToCsv(a.period.id, a.coop.id, true);

      expect(csv).toContain('"Annelies Verbeke"');
      expect(csv).toContain('annelies@dbtest.invalid');
      expect(csv).not.toMatch(PII_B);
    });
  });
});
