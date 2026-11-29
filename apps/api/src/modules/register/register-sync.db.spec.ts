import { PrismaClient, RegistrationStatus } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterSyncService } from './register-sync.service';

const at = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describeDb('RegisterSyncService (database)', () => {
  let prisma: PrismaClient;
  let holdings: HoldingsAsOfService;
  let service: RegisterSyncService;
  const coopIds: string[] = [];

  async function newCoop() {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    const cls = await createTestShareClass(prisma, coop.id);
    return { coopId: coop.id, classId: cls.id };
  }

  async function buy(
    coopId: string,
    classId: string,
    shareholderId: string,
    quantity: number,
    registerDate: Date,
    status: RegistrationStatus = 'COMPLETED',
  ) {
    return prisma.registration.create({
      data: {
        coopId,
        shareholderId,
        shareClassId: classId,
        type: 'BUY',
        status,
        quantity,
        pricePerShare: 25,
        totalAmount: quantity * 25,
        registerDate,
      },
    });
  }

  async function payment(coopId: string, registrationId: string, amount: number, bankDate: Date) {
    return prisma.payment.create({ data: { coopId, registrationId, amount, bankDate } });
  }

  /** The rows ShareTransferService writes for a one-lot transfer. */
  async function transfer(
    coopId: string,
    classId: string,
    fromId: string,
    toId: string,
    lotId: string,
    quantity: number,
    date: Date,
  ) {
    const st = await prisma.shareTransfer.create({
      data: {
        coopId,
        fromShareholderId: fromId,
        toShareholderId: toId,
        shareClassId: classId,
        quantity,
        totalAmount: quantity * 25,
        transferDate: date,
        reason: 'GIFT',
        idempotencyKey: `k-${Date.now()}-${Math.random()}`,
      },
    });
    const common = {
      coopId,
      shareClassId: classId,
      status: 'COMPLETED' as const,
      quantity,
      pricePerShare: 25,
      totalAmount: quantity * 25,
      registerDate: date,
      processedAt: date,
      shareTransferId: st.id,
    };
    const sell = await prisma.registration.create({
      data: {
        ...common,
        shareholderId: fromId,
        type: 'SELL',
        sellsRegistrationId: lotId,
        toShareholderId: toId,
      },
    });
    const transferIn = await prisma.registration.create({
      data: { ...common, shareholderId: toId, type: 'BUY', fromShareholderId: fromId },
    });
    await payment(coopId, sell.id, quantity * 25, date);
    await payment(coopId, transferIn.id, quantity * 25, date);
    return { st, sell, transferIn };
  }

  beforeAll(() => {
    prisma = createTestPrisma();
    const db = prisma as unknown as PrismaService;
    holdings = new HoldingsAsOfService(db);
    service = new RegisterSyncService(db, holdings);
  });

  afterAll(async () => {
    const inCoops = { coopId: { in: coopIds } };
    await prisma.payment.deleteMany({ where: inCoops });
    await prisma.registration.deleteMany({ where: inCoops });
    await prisma.shareTransfer.deleteMany({ where: inCoops });
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  describe('a coop with issues, payments, a withdrawal and a transfer', () => {
    let coopId: string;
    let classId: string;
    let alice: string;
    let bob: string;
    let aliceBuyId: string;
    let alicePaymentId: string;

    beforeAll(async () => {
      ({ coopId, classId } = await newCoop());
      alice = (await createTestShareholder(prisma, coopId)).id;
      bob = (await createTestShareholder(prisma, coopId)).id;
      const aliceBuy = await buy(coopId, classId, alice, 10, at('2024-01-10'));
      aliceBuyId = aliceBuy.id;
      alicePaymentId = (await payment(coopId, aliceBuy.id, 250, at('2024-01-15'))).id;
      const bobBuy = await buy(coopId, classId, bob, 4, at('2024-02-01'), 'ACTIVE');
      await payment(coopId, bobBuy.id, 100, at('2024-02-03'));
      await buy(coopId, classId, bob, 99, at('2024-02-02'), 'PENDING');
      const withdrawal = await prisma.registration.create({
        data: {
          coopId,
          shareholderId: alice,
          shareClassId: classId,
          type: 'SELL',
          status: 'COMPLETED',
          quantity: 2,
          pricePerShare: 25,
          totalAmount: 50,
          registerDate: at('2024-03-01'),
          processedAt: at('2024-03-05'),
          sellsRegistrationId: aliceBuy.id,
        },
      });
      await payment(coopId, withdrawal.id, 50, at('2024-03-10'));
      await transfer(coopId, classId, alice, bob, aliceBuy.id, 3, at('2024-04-01'));
    });

    it('dry run plans without writing', async () => {
      const result = await service.syncCoop(coopId, 'BACKFILL', { dryRun: true });
      expect(result).toEqual({
        coopId,
        appended: 7,
        corrected: 0,
        lastSequenceNumber: 0,
        dryRun: true,
      });
      expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(0);
    });

    it('backfills in chronological order with a valid chain, then appends nothing', async () => {
      const first = await service.syncCoop(coopId, 'BACKFILL');
      expect(first).toMatchObject({ appended: 7, corrected: 0, lastSequenceNumber: 7 });

      const entries = await prisma.registerEntry.findMany({
        where: { coopId },
        orderBy: { sequenceNumber: 'asc' },
      });
      expect(entries.map((e) => e.sequenceNumber)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(entries.map((e) => e.entryType)).toEqual([
        'ISSUE',
        'PAYMENT',
        'ISSUE',
        'PAYMENT',
        'WITHDRAWAL',
        'REPAYMENT',
        'TRANSFER',
      ]);
      expect(
        entries.every((e) => e.actorType === 'UNKNOWN_BACKFILL' && e.origin === 'BACKFILL'),
      ).toBe(true);
      const t = entries[6];
      expect(t).toMatchObject({
        shareholderId: alice,
        counterpartyShareholderId: bob,
        quantity: 3,
        transferReason: 'GIFT',
        lotId: aliceBuyId,
      });
      expect(t.counterpartyLotId).toBeTruthy();
      expect(Number(t.paidInAmount)).toBe(75);
      expect(await service.verifyChain(coopId)).toBeNull();

      const second = await service.syncCoop(coopId, 'BACKFILL');
      expect(second).toMatchObject({ appended: 0, corrected: 0, lastSequenceNumber: 7 });
      const live = await service.syncShareholder(coopId, bob, 'LIVE');
      expect(live).toMatchObject({ appended: 0, corrected: 0 });
    });

    it('reconciles cleanly after the backfill', async () => {
      const report = await service.reconcile(coopId);
      expect(report.mismatchedShareholderIds).toEqual([]);
      expect(report).toMatchObject({ ok: true, expectedMembers: 2, registerMembers: 2 });
      expect(report.classes).toEqual([
        expect.objectContaining({
          shareClassId: classId,
          expectedShares: 12,
          registerShares: 12,
          expectedPaidIn: 300,
          registerPaidIn: 300,
        }),
      ]);
    });

    it('rejects UPDATE and DELETE of an entry', async () => {
      const entry = await prisma.registerEntry.findFirstOrThrow({ where: { coopId } });
      await expect(
        prisma.registerEntry.update({ where: { id: entry.id }, data: { note: 'x' } }),
      ).rejects.toThrow(/append-only/);
      await expect(prisma.registerEntry.delete({ where: { id: entry.id } })).rejects.toThrow(
        /append-only/,
      );
      expect(await service.verifyChain(coopId)).toBeNull();
    });

    it('corrects a changed payment date; the earlier knownAt view keeps the old picture', async () => {
      await prisma.$executeRaw`UPDATE "payments" SET "bankDate" = ${at('2024-03-20')} WHERE "id" = ${alicePaymentId}`;

      // the guard refuses before anything is written
      await expect(service.syncCoop(coopId, 'BACKFILL', { maxCorrections: 0 })).rejects.toThrow(
        /1 corrections; the limit is 0/,
      );
      expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(7);

      const result = await service.syncShareholder(coopId, alice, 'LIVE');
      expect(result).toMatchObject({ appended: 1, corrected: 1, lastSequenceNumber: 9 });
      const [correction, replacement] = await prisma.registerEntry.findMany({
        where: { coopId, sequenceNumber: { gte: 8 } },
        orderBy: { sequenceNumber: 'asc' },
      });
      expect(correction).toMatchObject({
        entryType: 'CORRECTION',
        sourceType: 'PAYMENT',
        sourceId: alicePaymentId,
        sourceRevision: 0,
        effectiveDate: day('2024-01-15'),
        actorType: 'SYSTEM',
        origin: 'LIVE',
      });
      expect(replacement).toMatchObject({
        entryType: 'PAYMENT',
        sourceRevision: 1,
        effectiveDate: day('2024-03-20'),
      });
      expect(await service.verifyChain(coopId)).toBeNull();

      const before = new Date(correction.recordedAt.getTime() - 1);
      const oldView = await holdings.getMemberHoldingAsOf(coopId, alice, day('2024-02-01'), {
        knownAt: before,
      });
      const newView = await holdings.getMemberHoldingAsOf(coopId, alice, day('2024-02-01'));
      expect(oldView?.totalPaidInAmount).toBe(250);
      expect(newView?.totalPaidInAmount).toBe(0);

      expect(await service.syncCoop(coopId, 'BACKFILL')).toMatchObject({
        appended: 0,
        corrected: 0,
      });
      expect((await service.reconcile(coopId)).ok).toBe(true);
    });

    it('reports a mismatch when a source row is added without a sync', async () => {
      const extra = await buy(coopId, classId, bob, 1, at('2024-05-01'));
      const report = await service.reconcile(coopId);
      expect(report.ok).toBe(false);
      expect(report.mismatchedShareholderIds).toEqual([bob]);
      await service.syncAfterOperation(coopId, [bob]);
      expect((await service.reconcile(coopId)).ok).toBe(true);
      expect(
        await prisma.registerEntry.count({ where: { coopId, sourceId: extra.id, origin: 'LIVE' } }),
      ).toBe(1);
    });
  });

  it('writes nothing for an uninitialised coop on a live operation; the backfill starts it', async () => {
    const { coopId, classId } = await newCoop();
    const alice = (await createTestShareholder(prisma, coopId)).id;
    const bob = (await createTestShareholder(prisma, coopId)).id;
    const aliceBuy = await buy(coopId, classId, alice, 2, at('2023-01-10'));
    await payment(coopId, aliceBuy.id, 50, at('2023-01-12'));
    const bobBuy = await buy(coopId, classId, bob, 1, at('2024-06-01'));
    await payment(coopId, bobBuy.id, 25, at('2024-06-02'));

    await service.syncAfterOperation(coopId, [bob]);
    expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(0);

    // The backfill CLI calls syncCoop directly: whole coop, chronological numbers.
    await service.syncCoop(coopId, 'BACKFILL');
    const entries = await prisma.registerEntry.findMany({
      where: { coopId },
      orderBy: { sequenceNumber: 'asc' },
    });
    expect(entries.map((e) => e.shareholderId)).toEqual([alice, alice, bob, bob]);
    expect(entries.every((e) => e.origin === 'BACKFILL')).toBe(true);
    const days = entries.map((e) => e.effectiveDate.getTime());
    expect(days).toEqual([...days].sort((a, b) => a - b));
    expect(await service.verifyChain(coopId)).toBeNull();

    // Once initialised, live operations append per member.
    const bobSecond = await buy(coopId, classId, bob, 1, at('2024-07-01'));
    await service.syncAfterOperation(coopId, [bob]);
    const live = await prisma.registerEntry.findMany({
      where: { coopId, sourceId: bobSecond.id },
    });
    expect(live.map((e) => [e.entryType, e.origin])).toEqual([['ISSUE', 'LIVE']]);
    expect(await service.verifyChain(coopId)).toBeNull();
  });

  it('keeps tenants apart', async () => {
    const a = await newCoop();
    const b = await newCoop();
    const shA = (await createTestShareholder(prisma, a.coopId)).id;
    const shB = (await createTestShareholder(prisma, b.coopId)).id;
    const buyA = await buy(a.coopId, a.classId, shA, 2, at('2024-01-01'));
    const buyB = await buy(b.coopId, b.classId, shB, 2, at('2024-01-01'));
    await payment(a.coopId, buyA.id, 50, at('2024-01-02'));
    await payment(b.coopId, buyB.id, 50, at('2024-01-02'));

    expect(await service.syncCoop(a.coopId, 'BACKFILL')).toMatchObject({ appended: 2 });
    expect(await prisma.registerEntry.count({ where: { coopId: b.coopId } })).toBe(0);
    expect(
      await prisma.registerEntry.count({
        where: { coopId: a.coopId, shareholderId: { not: shA } },
      }),
    ).toBe(0);

    // a member of coop B, synced as if in coop A: nothing written, no error
    expect(await service.syncShareholder(a.coopId, shB, 'LIVE')).toEqual({
      coopId: a.coopId,
      appended: 0,
      corrected: 0,
      lastSequenceNumber: 2,
      dryRun: false,
    });
    expect(await prisma.registerEntry.count({ where: { coopId: b.coopId } })).toBe(0);
    expect(await prisma.registerEntry.count({ where: { coopId: a.coopId } })).toBe(2);
  });

  it('serialises concurrent writers: gap-free numbers, no duplicates, valid chain', async () => {
    const { coopId, classId } = await newCoop();
    const members: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const sh = (await createTestShareholder(prisma, coopId)).id;
      members.push(sh);
      const r = await buy(coopId, classId, sh, 1 + i, at(`2024-01-${String(10 + i)}`));
      await payment(coopId, r.id, (1 + i) * 25, at(`2024-02-${String(10 + i)}`));
    }

    const results = await Promise.all([
      ...members.map((id) => service.syncShareholder(coopId, id, 'LIVE')),
      service.syncCoop(coopId, 'BACKFILL'),
      service.syncCoop(coopId, 'BACKFILL'),
    ]);
    expect(results.reduce((sum, r) => sum + r.appended, 0)).toBe(24);

    const entries = await prisma.registerEntry.findMany({
      where: { coopId },
      orderBy: { sequenceNumber: 'asc' },
    });
    expect(entries.map((e) => e.sequenceNumber)).toEqual(
      Array.from({ length: 24 }, (_, i) => i + 1),
    );
    const keys = entries.map(
      (e) => `${e.sourceType}:${e.sourceId}:${e.entryType}:${e.sourceRevision}`,
    );
    expect(new Set(keys).size).toBe(24);
    expect(await service.verifyChain(coopId)).toBeNull();
  });

  it('continues the revision line when a source row moves to another member', async () => {
    const { coopId, classId } = await newCoop();
    const alice = (await createTestShareholder(prisma, coopId)).id;
    const bob = (await createTestShareholder(prisma, coopId)).id;
    const carol = (await createTestShareholder(prisma, coopId)).id;
    const lot = await buy(coopId, classId, alice, 5, at('2024-01-01'));
    const { sell } = await transfer(coopId, classId, alice, bob, lot.id, 2, at('2024-02-01'));
    await service.syncCoop(coopId, 'BACKFILL');

    await prisma.$executeRaw`UPDATE "registrations" SET "toShareholderId" = ${carol} WHERE "id" = ${sell.id}`;
    // carol's scope has no entry of hers yet; the SELL's revision 0 must still be found
    expect(await service.syncShareholder(coopId, carol, 'LIVE')).toMatchObject({
      appended: 1,
      corrected: 1,
    });
    const rows = await prisma.registerEntry.findMany({
      where: { coopId, sourceId: sell.id },
      orderBy: { sequenceNumber: 'asc' },
    });
    expect(rows.map((r) => [r.entryType, r.sourceRevision, r.counterpartyShareholderId])).toEqual([
      ['TRANSFER', 0, bob],
      ['CORRECTION', 0, null],
      ['TRANSFER', 1, carol],
    ]);
    expect(await service.syncShareholder(coopId, bob, 'LIVE')).toMatchObject({
      appended: 0,
      corrected: 0,
    });
    expect(await service.verifyChain(coopId)).toBeNull();
  });

  it('deleting the coop cascades its register entries', async () => {
    const { coopId, classId } = await newCoop();
    const sh = (await createTestShareholder(prisma, coopId)).id;
    const r = await buy(coopId, classId, sh, 1, at('2024-01-01'));
    await service.syncCoop(coopId, 'BACKFILL');
    expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(1);

    await prisma.registration.deleteMany({ where: { id: r.id } });
    await prisma.coop.delete({ where: { id: coopId } });
    expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(0);
  });

  it('detects a tampered chain', async () => {
    const { coopId, classId } = await newCoop();
    const sh = (await createTestShareholder(prisma, coopId)).id;
    await buy(coopId, classId, sh, 1, at('2024-01-01'));
    await buy(coopId, classId, sh, 2, at('2024-01-02'));
    await service.syncCoop(coopId, 'BACKFILL');
    expect(await service.verifyChain(coopId)).toBeNull();

    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        'ALTER TABLE "register_entries" DISABLE TRIGGER "register_entries_no_update"',
      ),
      prisma.$executeRaw`UPDATE "register_entries" SET "quantity" = 5 WHERE "coopId" = ${coopId} AND "sequenceNumber" = 2`,
      prisma.$executeRawUnsafe(
        'ALTER TABLE "register_entries" ENABLE TRIGGER "register_entries_no_update"',
      ),
    ]);
    expect(await service.verifyChain(coopId)).toBe(2);
  });
});
