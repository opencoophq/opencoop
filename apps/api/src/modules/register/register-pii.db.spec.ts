// The reads render no PDF; the mocks keep the ESM-only renderer out of jest.
jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  describeDb,
} from '../../test-utils/test-db';
import { CapitalExportService } from '../admin/capital-export/capital-export.service';
import { ReportsService } from '../admin/reports.service';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterService } from './register.service';
import { insertChainedEntries } from './register-test-utils';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// Fictional members with every personal field filled in. Without canViewPII none
// of these values may appear in a register read, in any coop.
const PERSONAL = /Fien|Fictief|Voorbeeld NV|@example\.test|Teststraat|BE68539007547034/;

// Two coops, each with an initialised formal register, a gift between two members
// and a member number on one side only, so both label forms are exercised.
describeDb('Register reads and canViewPII (database)', () => {
  let prisma: PrismaClient;
  let register: RegisterService;
  let reports: ReportsService;
  const coops: Array<{ id: string; person: string; company: string }> = [];

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    const db = prisma as unknown as PrismaService;
    const holdings = new HoldingsAsOfService(db);
    // reconcile() is not called here, so the sync service is not needed.
    register = new RegisterService(db, holdings, {} as never);
    reports = new ReportsService(db, holdings, new CapitalExportService(db, holdings));

    for (let i = 0; i < 2; i++) {
      const coopId = (await createTestCoop(prisma)).id;
      await prisma.coop.update({
        where: { id: coopId },
        data: { formalRegisterEnabled: true, registerInitialisedAt: d('2024-01-01') },
      });
      const shareClassId = (await createTestShareClass(prisma, coopId)).id;
      const person = await prisma.shareholder.create({
        data: {
          coopId,
          type: 'INDIVIDUAL',
          status: 'ACTIVE',
          memberNumber: 7,
          firstName: 'Fien',
          lastName: 'Fictief',
          email: 'fien@example.test',
          bankIban: 'BE68539007547034',
          address: { street: 'Teststraat', houseNumber: '1', postalCode: '1000', city: 'X' },
        },
      });
      const company = await prisma.shareholder.create({
        data: {
          coopId,
          type: 'COMPANY',
          status: 'ACTIVE',
          companyName: 'Voorbeeld NV',
          email: 'info@example.test',
        },
      });
      await insertChainedEntries(prisma, coopId, [
        {
          entryType: 'ISSUE',
          effectiveDate: d('2024-01-01'),
          recordedAt: d('2024-01-01'),
          shareholderId: person.id,
          shareClassId,
          quantity: 10,
          amount: 100,
          lotId: `lot-${person.id}`,
        },
        {
          entryType: 'PAYMENT',
          effectiveDate: d('2024-01-10'),
          recordedAt: d('2024-01-10'),
          shareholderId: person.id,
          shareClassId,
          amount: 100,
          lotId: `lot-${person.id}`,
        },
        {
          entryType: 'TRANSFER',
          effectiveDate: d('2024-06-01'),
          recordedAt: d('2024-06-01'),
          shareholderId: person.id,
          counterpartyShareholderId: company.id,
          shareClassId,
          quantity: 4,
          pricePerShare: 10,
          amount: 40,
          paidInAmount: 40,
          transferReason: 'GIFT',
          lotId: `lot-${person.id}`,
          counterpartyLotId: `lot-${company.id}`,
          groupId: `transfer-${coopId}`,
        },
      ]);
      coops.push({ id: coopId, person: person.id, company: company.id });
    }
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('holdings: member labels only, figures unchanged, own coop only', async () => {
    for (const coop of coops) {
      const out = await register.getHoldings(coop.id, { asOf: '2024-12-31' }, false);
      expect(JSON.stringify(out)).not.toMatch(PERSONAL);
      const byId = new Map(out.members.map((m) => [m.shareholderId, m]));
      expect([...byId.keys()].sort()).toEqual([coop.person, coop.company].sort());
      expect(byId.get(coop.person)?.name).toBe('Aandeelhouder #7');
      expect(byId.get(coop.company)?.name).toBe(`Aandeelhouder #${coop.company.slice(-4)}`);
    }
  });

  it('entries: member and counterparty labels only, own coop only', async () => {
    for (const coop of coops) {
      const entries = await register.getEntries(coop.id, { asOf: '2024-12-31' }, false);
      expect(JSON.stringify(entries)).not.toMatch(PERSONAL);
      expect(entries).toHaveLength(3);
      const transfer = entries.find((e) => e.entryType === 'TRANSFER');
      expect(transfer?.shareholder.name).toBe('Aandeelhouder #7');
      expect(transfer?.counterparty?.name).toBe(`Aandeelhouder #${coop.company.slice(-4)}`);
    }
  });

  it('dated shareholder register report (JSON and CSV): labels and *** only', async () => {
    for (const coop of coops) {
      const json = await reports.getShareholderRegister(coop.id, '2024-12-31', false);
      expect(JSON.stringify(json)).not.toMatch(PERSONAL);
      expect(json.shareholders.map((s) => s.email)).toEqual(['***', '***']);

      const { csv } = await reports.exportReport(
        coop.id,
        'shareholder-register',
        { date: '2024-12-31' },
        false,
      );
      expect(csv).not.toMatch(PERSONAL);
      expect(csv).toContain('Aandeelhouder #7');
    }
  });

  it('with canViewPII the same reads show the names', async () => {
    const [coop] = coops;
    const holdings = await register.getHoldings(coop.id, { asOf: '2024-12-31' }, true);
    expect(holdings.members.map((m) => m.name).sort()).toEqual(['Fien Fictief', 'Voorbeeld NV']);
    const json = await reports.getShareholderRegister(coop.id, '2024-12-31', true);
    expect(json.shareholders.map((s) => s.email).sort()).toEqual([
      'fien@example.test',
      'info@example.test',
    ]);
  });
});
