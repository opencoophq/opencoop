jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import {
  maskBankTransactionPII,
  maskPaymentPII,
  maskRegistrationListPII,
  maskRegistrationPII,
} from '../../common/utils/mask-pii';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { BankImportService } from '../bank-import/bank-import.service';
import { OgmService } from '../ogm/ogm.service';
import { PaymentsService } from '../payments/payments.service';
import { RegistrationsService } from '../registrations/registrations.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  describeDb,
} from '../../test-utils/test-db';
import { AppUrlService } from '../../common/urls/app-url.service';

/**
 * Registrations, unlinked payments, bank transactions and payment details
 * against a real database: what a coop admin without canViewPII receives (the
 * controller's masking helpers), and never another coop's members.
 */
describeDb('Member data in transactions and bank matching (database)', () => {
  let prisma: PrismaClient;
  let registrations: RegistrationsService;
  let payments: PaymentsService;
  let bankImport: BankImportService;
  const notifyAdminsOnEvent = jest.fn().mockResolvedValue(undefined);
  const sendSharePurchaseConfirmation = jest.fn().mockResolvedValue(undefined);

  // Users get their own domain: other db specs delete every `@dbtest.invalid` user,
  // and a bank import holds its importer with onDelete: Restrict.
  const USER_DOMAIN = '@dbtest-txpii.invalid';
  let seq = 0;
  const unique = (tag: string) => `${Date.now()}${(seq += 1)}${tag}`;

  async function seedCoop(
    member: {
      firstName: string;
      lastName: string;
      email: string;
      bankIban: string;
      bankBic: string;
      memberNumber: number;
      loginEmail: string;
    },
    coopName: string,
  ) {
    const created = await createTestCoop(prisma);
    const coop = await prisma.coop.update({
      where: { id: created.id },
      data: {
        name: coopName,
        bankIban: 'BE71096123456769',
        bankBic: 'GKCCBEBB',
        emailEnabled: false,
      },
    });
    const shareClass = await createTestShareClass(prisma, coop.id);
    const login = await prisma.user.create({ data: { email: member.loginEmail } });
    const admin = await prisma.user.create({
      data: { email: `admin-${unique('')}${USER_DOMAIN}` },
    });
    const { loginEmail: _loginEmail, ...shareholderData } = member;
    const shareholder = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        userId: login.id,
        ...shareholderData,
      },
    });
    const ogm = (n: string) => `+++${coop.ogmPrefix}/${n}/${unique('').slice(-5)}+++`;
    const buy = await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: shareholder.id,
        shareClassId: shareClass.id,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 3,
        pricePerShare: 10,
        totalAmount: 30,
        ogmCode: ogm('0001'),
        registerDate: new Date('2026-03-01T10:00:00Z'),
        createdAt: new Date('2026-03-01T10:00:00Z'),
      },
    });
    const sell = await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: shareholder.id,
        shareClassId: shareClass.id,
        type: 'SELL',
        status: 'PENDING',
        quantity: 1,
        pricePerShare: 10,
        totalAmount: 10,
        ogmCode: ogm('0002'),
        sellsRegistrationId: buy.id,
        registerDate: new Date('2026-04-01T10:00:00Z'),
        createdAt: new Date('2026-04-01T10:00:00Z'),
      },
    });
    // Not linked to a bank line: offered in payments/unlinked.
    const unlinkedPayment = await prisma.payment.create({
      data: {
        coopId: coop.id,
        registrationId: buy.id,
        amount: 20,
        bankDate: new Date('2026-03-02T10:00:00Z'),
      },
    });
    const statement = await prisma.bankImport.create({
      data: { coopId: coop.id, fileName: 'statement.csv', importedById: admin.id },
    });
    const matchedTransaction = await prisma.bankTransaction.create({
      data: {
        coopId: coop.id,
        bankImportId: statement.id,
        date: new Date('2026-03-03T10:00:00Z'),
        amount: 10,
        counterparty: `${member.firstName} ${member.lastName}`,
        ogmCode: buy.ogmCode,
        referenceText: buy.ogmCode,
        matchStatus: 'AUTO_MATCHED',
      },
    });
    const matchedPayment = await prisma.payment.create({
      data: {
        coopId: coop.id,
        registrationId: buy.id,
        amount: 10,
        bankDate: new Date('2026-03-03T10:00:00Z'),
        bankTransactionId: matchedTransaction.id,
      },
    });
    const unmatchedTransaction = await prisma.bankTransaction.create({
      data: {
        coopId: coop.id,
        date: new Date('2026-03-04T10:00:00Z'),
        amount: 25,
        counterparty: `${member.firstName} ${member.lastName}`,
        referenceText: 'Inschrijving aandelen',
        pontoTransactionId: `dbtest-ponto-${unique('')}`,
      },
    });
    return {
      coop,
      shareClass,
      shareholder,
      buy,
      sell,
      unlinkedPayment,
      matchedPayment,
      matchedTransaction,
      unmatchedTransaction,
    };
  }

  let a: Awaited<ReturnType<typeof seedCoop>>;
  let b: Awaited<ReturnType<typeof seedCoop>>;
  const PII_A = /Annelies|Verbeke|annelies@dbtest|annelies-login|BE68539007547034|GEBABEBB/;
  const PII_B = /Bertrand|Wouters|bertrand@dbtest|bertrand-login|BE62510007547061|KREDBEBB/;
  const labelA = 'Aandeelhouder #51';

  async function deleteTestUsers() {
    await prisma.user.deleteMany({ where: { email: { endsWith: USER_DOMAIN } } });
  }

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    await deleteTestUsers();
    const adminNotifications = { notifyAdminsOnEvent } as any;
    // These coops have no formal register; the live hook is not under test.
    const registerSync = { syncAfterOperation: jest.fn().mockResolvedValue(undefined) } as any;
    registrations = new RegistrationsService(
      prisma as any,
      {} as any, // DocumentsService: not used by the methods under test
      { sendSharePurchaseConfirmation } as any,
      adminNotifications,
      {} as any, // ShareholderStatusService: not used by the methods under test
      new OgmService(prisma as any),
      registerSync,
      new AppUrlService(),
    );
    payments = new PaymentsService(
      prisma as any,
      registrations,
      adminNotifications,
      {} as any,
      registerSync,
    );
    bankImport = new BankImportService(
      prisma as any,
      registrations,
      {} as any,
      {} as any,
      new OgmService(prisma as any),
      registerSync,
      new PlanLimitsService(prisma as any),
    );
    a = await seedCoop(
      {
        firstName: 'Annelies',
        lastName: 'Verbeke',
        email: 'annelies@dbtest.invalid',
        bankIban: 'BE68539007547034',
        bankBic: 'GEBABEBB',
        memberNumber: 51,
        loginEmail: `annelies-login${USER_DOMAIN}`,
      },
      'Coop A',
    );
    b = await seedCoop(
      {
        firstName: 'Bertrand',
        lastName: 'Wouters',
        email: 'bertrand@dbtest.invalid',
        bankIban: 'BE62510007547061',
        bankBic: 'KREDBEBB',
        memberNumber: 52,
        loginEmail: `bertrand-login${USER_DOMAIN}`,
      },
      'Coop B',
    );
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await deleteTestUsers();
    await prisma.$disconnect();
  });

  describe('GET registrations', () => {
    it('lists only registrations of the coop', async () => {
      const result = await registrations.findAll(a.coop.id, {});

      expect(result.items.map((r) => r.id).sort()).toEqual([a.buy.id, a.sell.id].sort());
      expect(result.items.every((r) => r.shareholder.id === a.shareholder.id)).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(PII_B);
    });

    it('hides name and email without canViewPII and keeps ids and amounts', async () => {
      const result = maskRegistrationListPII(await registrations.findAll(a.coop.id, {}));

      const buy = result.items.find((r) => r.id === a.buy.id)!;
      expect(buy).toEqual(
        expect.objectContaining({
          id: a.buy.id,
          ogmCode: a.buy.ogmCode,
          quantity: 3,
          totalPaid: 30,
          shareholder: expect.objectContaining({
            id: a.shareholder.id,
            memberNumber: 51,
            firstName: labelA,
            lastName: '',
          }),
        }),
      );
      expect(Number(buy.totalAmount)).toBe(30);
      expect(JSON.stringify(result)).not.toMatch(PII_A);
      expect(JSON.stringify(result)).not.toMatch(PII_B);
    });
  });

  describe('GET payments/unlinked', () => {
    it('offers only payments of the coop that have no bank line', async () => {
      const unlinked = await payments.findUnlinkedByCoopId(a.coop.id);

      expect(unlinked.map((p) => p.id)).toEqual([a.unlinkedPayment.id]);
      expect(unlinked[0].registration!.shareholder.lastName).toBe('Verbeke');
      expect(JSON.stringify(unlinked)).not.toMatch(PII_B);
    });

    it('hides the member name without canViewPII and keeps amount and OGM', async () => {
      const unlinked = (await payments.findUnlinkedByCoopId(a.coop.id)).map(maskPaymentPII);

      expect(unlinked).toEqual([
        expect.objectContaining({
          id: a.unlinkedPayment.id,
          registrationId: a.buy.id,
          registration: expect.objectContaining({
            ogmCode: a.buy.ogmCode,
            shareholder: expect.objectContaining({ id: a.shareholder.id, firstName: labelA }),
          }),
        }),
      ]);
      expect(Number(unlinked[0].amount)).toBe(20);
      expect(JSON.stringify(unlinked)).not.toMatch(PII_A);
    });

    it("does not find another coop's member by name", async () => {
      await expect(payments.findUnlinkedByCoopId(a.coop.id, 'Wouters')).resolves.toEqual([]);
      await expect(payments.findUnlinkedByCoopId(a.coop.id, 'Verbeke')).resolves.toHaveLength(1);
    });
  });

  describe('GET bank-transactions', () => {
    it('lists only bank lines of the coop', async () => {
      const lines = await bankImport.getTransactions(a.coop.id);

      expect(lines.map((t) => t.id).sort()).toEqual(
        [a.matchedTransaction.id, a.unmatchedTransaction.id].sort(),
      );
      expect(JSON.stringify(lines)).not.toMatch(PII_B);
    });

    it('hides counterparty and member name without canViewPII and keeps the reference', async () => {
      const lines = (await bankImport.getTransactions(a.coop.id)).map(maskBankTransactionPII);

      const matched = lines.find((t) => t.id === a.matchedTransaction.id)!;
      expect(matched).toEqual(
        expect.objectContaining({
          counterparty: '***',
          referenceText: a.buy.ogmCode,
          ogmCode: a.buy.ogmCode,
          matchedPayment: expect.objectContaining({
            id: a.matchedPayment.id,
            registration: expect.objectContaining({
              id: a.buy.id,
              shareholder: expect.objectContaining({ id: a.shareholder.id, firstName: labelA }),
            }),
          }),
        }),
      );
      expect(Number(matched.amount)).toBe(10);
      expect(JSON.stringify(lines)).not.toMatch(PII_A);
      expect(JSON.stringify(lines)).not.toMatch(PII_B);
    });
  });

  describe('GET bank-transactions/unmatched', () => {
    it('lists only unmatched Ponto lines of the coop, with the counterparty and free text hidden', async () => {
      const raw = await bankImport.getUnmatchedTransactions(a.coop.id);
      expect(raw.map((t) => t.id)).toEqual([a.unmatchedTransaction.id]);
      expect(raw[0].counterparty).toBe('Annelies Verbeke');

      const lines = raw.map(maskBankTransactionPII);
      expect(lines).toEqual([
        expect.objectContaining({
          id: a.unmatchedTransaction.id,
          counterparty: '***',
          // Free text without a structured (OGM) reference can name a person.
          referenceText: '***',
          pontoTransactionId: a.unmatchedTransaction.pontoTransactionId,
        }),
      ]);
      expect(Number(lines[0].amount)).toBe(25);
      expect(JSON.stringify(lines)).not.toMatch(PII_A);
      expect(JSON.stringify(lines)).not.toMatch(PII_B);
    });
  });

  describe('GET registrations/:id/payment-details', () => {
    it("keeps the coop's account on a purchase and hides the member name without canViewPII", async () => {
      const details = await registrations.getPaymentDetails(a.buy.id, a.coop.id, false);

      expect(details).toEqual({
        direction: 'incoming',
        beneficiaryName: 'Coop A',
        iban: 'BE71096123456769',
        bic: 'GKCCBEBB',
        bankDetailsHidden: false,
        amount: 30,
        ogmCode: a.buy.ogmCode,
        shareholderName: labelA,
        quantity: 3,
      });
    });

    it("hides the member's account and name on a sale without canViewPII", async () => {
      const details = await registrations.getPaymentDetails(a.sell.id, a.coop.id, false);

      expect(details).toEqual({
        direction: 'outgoing',
        beneficiaryName: labelA,
        iban: '',
        bic: '',
        bankDetailsHidden: true,
        amount: 10,
        ogmCode: a.sell.ogmCode,
        shareholderName: labelA,
        quantity: 1,
      });
      expect(JSON.stringify(details)).not.toMatch(PII_A);
    });

    it("shows the member's account and name on a sale with canViewPII", async () => {
      const details = await registrations.getPaymentDetails(a.sell.id, a.coop.id, true);

      expect(details).toEqual(
        expect.objectContaining({
          direction: 'outgoing',
          beneficiaryName: 'Annelies Verbeke',
          iban: 'BE68539007547034',
          bic: 'GEBABEBB',
          bankDetailsHidden: false,
          shareholderName: 'Annelies Verbeke',
        }),
      );
    });

    it("answers 404 for another coop's registration", async () => {
      await expect(registrations.getPaymentDetails(b.buy.id, a.coop.id, false)).rejects.toThrow(
        NotFoundException,
      );
      await expect(registrations.getPaymentDetails(b.sell.id, a.coop.id, true)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('POST shareholders/:id/buy and /sell', () => {
    it('hides name, email and account in the created purchase without canViewPII', async () => {
      const created = await registrations.createBuy({
        coopId: a.coop.id,
        shareholderId: a.shareholder.id,
        shareClassId: a.shareClass.id,
        quantity: 2,
      });
      // The coop has e-mail switched off, so nothing is sent.
      expect(sendSharePurchaseConfirmation).not.toHaveBeenCalled();
      expect(created.shareholder.bankIban).toBe('BE68539007547034');

      const masked = maskRegistrationPII(created);
      expect(masked).toEqual(
        expect.objectContaining({
          id: created.id,
          type: 'BUY',
          ogmCode: created.ogmCode,
          shareholder: expect.objectContaining({
            id: a.shareholder.id,
            firstName: labelA,
            lastName: '',
            email: '***',
            bankIban: '***',
            bankBic: '***',
            user: { email: '***' },
          }),
        }),
      );
      expect(created.ogmCode).toBeTruthy();
      expect(Number(masked.totalAmount)).toBe(20);
      expect(JSON.stringify(masked)).not.toMatch(PII_A);
    });

    it('hides name, email and account in the created sale without canViewPII', async () => {
      const created = await registrations.createSell({
        coopId: a.coop.id,
        shareholderId: a.shareholder.id,
        registrationId: a.buy.id,
        quantity: 1,
      });
      expect(created.shareholder.email).toBe('annelies@dbtest.invalid');

      const masked = maskRegistrationPII(created);
      expect(masked).toEqual(
        expect.objectContaining({
          id: created.id,
          type: 'SELL',
          sellsRegistrationId: a.buy.id,
          shareholder: expect.objectContaining({
            id: a.shareholder.id,
            firstName: labelA,
            email: '***',
            bankIban: '***',
            bankBic: '***',
          }),
        }),
      );
      expect(Number(masked.totalAmount)).toBe(10);
      expect(JSON.stringify(masked)).not.toMatch(PII_A);
    });
  });
});
