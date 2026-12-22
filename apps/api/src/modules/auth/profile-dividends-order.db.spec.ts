// documents.service loads @react-pdf (ESM), which Jest cannot parse; getProfile never uses it.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { PrismaClient } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';
import { AuthService } from './auth.service';
import { AppUrlService } from '../../common/urls/app-url.service';

// The member portal's dividends table (dashboard/dividends) renders
// GET /auth/me's dividendPayouts in the order the API returns them.
// Without an orderBy, Postgres returns rows in storage order, so a year
// that was calculated late shows up out of place.
describeDb('getProfile dividend payouts order (database)', () => {
  let prisma: PrismaClient;
  let service: AuthService;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    prisma = createTestPrisma();
    service = new AuthService(
      prisma as never,
      {} as never, // usersService
      {} as never, // jwtService
      {} as never, // emailService
      {} as never, // authEmail
      {} as never, // coopsService
      {} as never, // auditService
      {} as never, // tokenService
      new AppUrlService(),
    );
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  });

  async function addPayout(coopId: string, shareholderId: string, year: number) {
    // Find or create the coop's period for that year (one period per coop and year).
    const period =
      (await prisma.dividendPeriod.findUnique({ where: { coopId_year: { coopId, year } } })) ??
      (await prisma.dividendPeriod.create({
        data: { coopId, year, dividendRate: 0.03, exDividendDate: new Date(`${year}-12-31`) },
      }));
    await prisma.dividendPayout.create({
      data: {
        dividendPeriodId: period.id,
        shareholderId,
        grossAmount: 10,
        withholdingTax: 3,
        netAmount: 7,
      },
    });
  }

  it('returns each shareholder’s payouts newest year first, whatever order they were created in', async () => {
    const coop = await createTestCoop(prisma);
    const user = await prisma.user.create({
      data: { email: `dividends-order-${Date.now()}@dbtest.invalid` },
    });
    createdUserIds.push(user.id);
    const own = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        userId: user.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: 'Db',
        lastName: 'Test',
      },
    });
    const minor = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        registeredByUserId: user.id,
        type: 'MINOR',
        status: 'ACTIVE',
        firstName: 'Db',
        lastName: 'Minor',
      },
    });

    // Created out of order on purpose, as when a coop calculates an older year late.
    for (const year of [2024, 2022, 2025, 2023]) {
      await addPayout(coop.id, own.id, year);
      await addPayout(coop.id, minor.id, year);
    }

    const profile = await service.getProfile(user.id);
    const years = (payouts: Array<{ dividendPeriod: { year: number } }>) =>
      payouts.map((p) => p.dividendPeriod.year);

    expect(years(profile.shareholders[0].dividendPayouts)).toEqual([2025, 2024, 2023, 2022]);
    expect(years(profile.registeredShareholders[0].dividendPayouts)).toEqual([
      2025, 2024, 2023, 2022,
    ]);
  });
});
