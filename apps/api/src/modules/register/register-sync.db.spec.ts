import { Logger } from '@nestjs/common';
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
import { toRegisterDay } from './register-dates';
import { RegisterSyncScheduler } from './register-sync.scheduler';
import { RegisterSyncService } from './register-sync.service';
import { ChainedEntryInput, insertChainedEntries } from './register-test-utils';

const at = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describeDb('RegisterSyncService (database)', () => {
  let prisma: PrismaClient;
  let holdings: HoldingsAsOfService;
  let service: RegisterSyncService;
  const coopIds: string[] = [];

  /** initialised: set Coop.registerInitialisedAt, as the backfill or coop creation does. */
  async function newCoop({ initialised = false }: { initialised?: boolean } = {}) {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    if (initialised) await markInitialised(coop.id);
    const cls = await createTestShareClass(prisma, coop.id);
    return { coopId: coop.id, classId: cls.id };
  }

  async function markInitialised(coopId: string) {
    await prisma.coop.update({
      where: { id: coopId },
      data: { registerInitialisedAt: new Date() },
    });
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
      ({ coopId, classId } = await newCoop({ initialised: true }));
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

  it('writes nothing live without the marker, even with entries; the marker starts live writes', async () => {
    const { coopId, classId } = await newCoop();
    const alice = (await createTestShareholder(prisma, coopId)).id;
    const bob = (await createTestShareholder(prisma, coopId)).id;
    const aliceBuy = await buy(coopId, classId, alice, 2, at('2023-01-10'));
    await payment(coopId, aliceBuy.id, 50, at('2023-01-12'));
    const bobBuy = await buy(coopId, classId, bob, 1, at('2024-06-01'));
    await payment(coopId, bobBuy.id, 25, at('2024-06-02'));

    await service.syncAfterOperation(coopId, [bob]);
    expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(0);

    // The backfill syncs the whole coop with chronological numbers ...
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

    // ... but entries alone do not initialise the register: no live write yet.
    const bobSecond = await buy(coopId, classId, bob, 1, at('2024-07-01'));
    await service.syncAfterOperation(coopId, [bob]);
    expect(await prisma.registerEntry.count({ where: { coopId, sourceId: bobSecond.id } })).toBe(0);

    // Once the marker is set (the backfill CLI does that after a clean run), live
    // operations append per member.
    await markInitialised(coopId);
    await service.syncAfterOperation(coopId, [bob]);
    const live = await prisma.registerEntry.findMany({
      where: { coopId, sourceId: bobSecond.id },
    });
    expect(live.map((e) => [e.entryType, e.origin])).toEqual([['ISSUE', 'LIVE']]);
    expect(await service.verifyChain(coopId)).toBeNull();
  });

  it('a new coop with the marker and zero entries writes its first payment live', async () => {
    const { coopId, classId } = await newCoop({ initialised: true });
    const sh = (await createTestShareholder(prisma, coopId)).id;
    const reg = await buy(coopId, classId, sh, 4, at('2026-11-20'), 'ACTIVE');
    const paid = await payment(coopId, reg.id, 40, at('2026-11-21'));

    await service.syncAfterOperation(coopId, [sh]);

    const entries = await prisma.registerEntry.findMany({
      where: { coopId },
      orderBy: { sequenceNumber: 'asc' },
    });
    expect(entries.map((e) => [e.sequenceNumber, e.entryType, e.sourceId, e.origin])).toEqual([
      [1, 'ISSUE', reg.id, 'LIVE'],
      [2, 'PAYMENT', paid.id, 'LIVE'],
    ]);
    expect(await service.verifyChain(coopId)).toBeNull();
  });

  it('the nightly catch-up writes only for coops with the marker', async () => {
    const without = await newCoop();
    const withMarker = await newCoop({ initialised: true });
    for (const coop of [without, withMarker]) {
      const sh = (await createTestShareholder(prisma, coop.coopId)).id;
      const r = await buy(coop.coopId, coop.classId, sh, 1, at('2024-05-01'));
      await payment(coop.coopId, r.id, 25, at('2024-05-02'));
    }
    const scheduler = new RegisterSyncScheduler(prisma as unknown as PrismaService, service);
    const log = jest
      .spyOn((scheduler as unknown as { logger: Logger }).logger, 'log')
      .mockImplementation(() => undefined);
    const warn = jest
      .spyOn((scheduler as unknown as { logger: Logger }).logger, 'warn')
      .mockImplementation(() => undefined);

    try {
      await scheduler.nightlyTick();
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }

    expect(await prisma.registerEntry.count({ where: { coopId: without.coopId } })).toBe(0);
    expect(await prisma.registerEntry.count({ where: { coopId: withMarker.coopId } })).toBe(2);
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

  it('reconciles a former member who keeps paid-in capital after selling every share', async () => {
    const { coopId, classId } = await newCoop();
    const sh = (await createTestShareholder(prisma, coopId)).id;
    const lot = await buy(coopId, classId, sh, 10, at('2024-01-10'));
    // 25 more than the 250 the shares cost
    await payment(coopId, lot.id, 275, at('2024-01-15'));
    const sell = await prisma.registration.create({
      data: {
        coopId,
        shareholderId: sh,
        shareClassId: classId,
        type: 'SELL',
        status: 'COMPLETED',
        quantity: 10,
        pricePerShare: 25,
        totalAmount: 250,
        registerDate: at('2024-03-01'),
        processedAt: at('2024-03-05'),
        sellsRegistrationId: lot.id,
      },
    });
    await payment(coopId, sell.id, 250, at('2024-03-10'));
    await service.syncCoop(coopId, 'BACKFILL');

    const register = await holdings.getHoldingsAsOf(coopId, toRegisterDay(new Date()), {
      includeFormerMembers: true,
    });
    expect(register.members).toEqual([
      expect.objectContaining({
        shareholderId: sh,
        isMember: false,
        totalShares: 0,
        totalPaidInAmount: 25,
        memberSince: null,
      }),
    ]);

    const report = await service.reconcile(coopId);
    expect(report.mismatchedShareholderIds).toEqual([]);
    expect(report).toMatchObject({ ok: true, expectedMembers: 0, registerMembers: 0 });
    expect(report.classes).toEqual([
      expect.objectContaining({
        expectedShares: 0,
        registerShares: 0,
        expectedPaidIn: 25,
        registerPaidIn: 25,
      }),
    ]);
  });

  it('a live sync gives up when the coop lock is held; the next one fills the gap', async () => {
    const { coopId, classId } = await newCoop({ initialised: true });
    const sh = (await createTestShareholder(prisma, coopId)).id;
    const lot = await buy(coopId, classId, sh, 10, at('2024-01-10'));
    await service.syncCoop(coopId, 'BACKFILL');
    expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(1);

    // A second connection plays the coop-wide sync: it holds the lock until released.
    const other = createTestPrisma();
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    let markLocked: () => void = () => undefined;
    const locked = new Promise<void>((resolve) => (markLocked = resolve));
    const holder = other.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`register:${coopId}`}::text, 0))`;
        markLocked();
        await released;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    const error = jest
      .spyOn((service as unknown as { logger: Logger }).logger, 'error')
      .mockImplementation(() => undefined);

    try {
      await Promise.race([locked, holder]);
      const paid = await payment(coopId, lot.id, 250, at('2024-01-15'));

      const started = Date.now();
      const outcome = await Promise.race([
        service.syncAfterOperation(coopId, [sh], { lockTimeoutMs: 300 }).then(() => 'returned'),
        sleep(3000).then(() => 'still waiting for the lock'),
      ]);
      expect(outcome).toBe('returned');
      expect(Date.now() - started).toBeLessThan(3000);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toContain(`coop ${coopId}, shareholders ${sh}`);
      expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(1);

      release();
      await holder;

      await service.syncAfterOperation(coopId, [sh]);
      expect(error).toHaveBeenCalledTimes(1);
      const entries = await prisma.registerEntry.findMany({
        where: { coopId },
        orderBy: { sequenceNumber: 'asc' },
      });
      expect(entries.map((e) => [e.sequenceNumber, e.entryType, e.sourceId, e.origin])).toEqual([
        [1, 'ISSUE', lot.id, 'BACKFILL'],
        [2, 'PAYMENT', paid.id, 'LIVE'],
      ]);
      expect(await service.verifyChain(coopId)).toBeNull();
    } finally {
      release();
      await holder.catch(() => undefined);
      await other.$disconnect();
      error.mockRestore();
    }
  });

  it('a batched live sync waits for the lock once, not once per member', async () => {
    const { coopId, classId } = await newCoop({ initialised: true });
    const members: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const sh = (await createTestShareholder(prisma, coopId)).id;
      members.push(sh);
      const r = await buy(coopId, classId, sh, 1, at(`2024-03-${String(10 + i)}`), 'ACTIVE');
      await payment(coopId, r.id, 25, at(`2024-03-${String(11 + i)}`));
    }

    const other = createTestPrisma();
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    let markLocked: () => void = () => undefined;
    const locked = new Promise<void>((resolve) => (markLocked = resolve));
    const holder = other.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`register:${coopId}`}::text, 0))`;
        markLocked();
        await released;
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
    const error = jest
      .spyOn((service as unknown as { logger: Logger }).logger, 'error')
      .mockImplementation(() => undefined);

    try {
      await Promise.race([locked, holder]);
      // 8 members x 1 s would be 8 s if the lock were taken per member. Wide margins keep
      // this stable on a slow CI runner.
      const started = Date.now();
      await service.syncAfterOperation(coopId, members, { lockTimeoutMs: 1000 });
      const elapsed = Date.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(950);
      expect(elapsed).toBeLessThan(4000);
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toContain(`coop ${coopId}, shareholders ${members[0]}`);
      expect(await prisma.registerEntry.count({ where: { coopId } })).toBe(0);
    } finally {
      release();
      await holder.catch(() => undefined);
      await other.$disconnect();
      error.mockRestore();
    }
  });

  it('a batched live sync writes every member in one transaction: gap-free, valid chain', async () => {
    const { coopId, classId } = await newCoop({ initialised: true });
    const members: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const sh = (await createTestShareholder(prisma, coopId)).id;
      members.push(sh);
      const r = await buy(coopId, classId, sh, 1 + i, at(`2024-04-${String(10 + i)}`), 'ACTIVE');
      await payment(coopId, r.id, 25, at(`2024-04-${String(11 + i)}`));
    }
    // A transfer between two of them: both scopes see its entry, it must be written once.
    const lot = await buy(coopId, classId, members[0], 4, at('2024-05-01'));
    await transfer(coopId, classId, members[0], members[1], lot.id, 2, at('2024-05-10'));

    const result = await service.syncShareholders(coopId, members, 'LIVE');
    expect(result).toMatchObject({ appended: 14, corrected: 0, lastSequenceNumber: 14 });

    const entries = await prisma.registerEntry.findMany({
      where: { coopId },
      orderBy: { sequenceNumber: 'asc' },
    });
    expect(entries.map((e) => e.sequenceNumber)).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 1),
    );
    expect(entries.filter((e) => e.entryType === 'TRANSFER')).toHaveLength(1);
    expect(await service.verifyChain(coopId)).toBeNull();
    // Nothing left for the coop-wide sync to add.
    expect(await service.syncCoop(coopId, 'BACKFILL')).toMatchObject({ appended: 0, corrected: 0 });
  });

  it('syncs two coops at the same time: each gets 1..n and a valid chain', async () => {
    const a = await newCoop();
    const b = await newCoop();
    const fill = async (coop: { coopId: string; classId: string }, members: number) => {
      for (let i = 0; i < members; i += 1) {
        const sh = (await createTestShareholder(prisma, coop.coopId)).id;
        const r = await buy(coop.coopId, coop.classId, sh, 1 + i, at(`2024-01-${10 + i}`));
        await payment(coop.coopId, r.id, (1 + i) * 25, at(`2024-02-${10 + i}`));
      }
    };
    await fill(a, 4);
    await fill(b, 3);

    const [resultA, resultB] = await Promise.all([
      service.syncCoop(a.coopId, 'BACKFILL'),
      service.syncCoop(b.coopId, 'BACKFILL'),
    ]);
    expect(resultA).toMatchObject({ appended: 8, corrected: 0, lastSequenceNumber: 8 });
    expect(resultB).toMatchObject({ appended: 6, corrected: 0, lastSequenceNumber: 6 });

    for (const [coop, count] of [
      [a, 8],
      [b, 6],
    ] as const) {
      const entries = await prisma.registerEntry.findMany({
        where: { coopId: coop.coopId },
        orderBy: { sequenceNumber: 'asc' },
        select: { sequenceNumber: true },
      });
      expect(entries.map((e) => e.sequenceNumber)).toEqual(
        Array.from({ length: count }, (_, i) => i + 1),
      );
      expect(await service.verifyChain(coop.coopId)).toBeNull();
    }
  });

  describe('database integrity rules', () => {
    let coopId: string;
    let classId: string;
    let alice: string;
    let bob: string;
    let other: { coopId: string; classId: string; shareholderId: string };

    /** A valid ISSUE for alice; a test overrides the field it wants to break. */
    const issue = (overrides: Partial<ChainedEntryInput> = {}): ChainedEntryInput => ({
      entryType: 'ISSUE',
      effectiveDate: day('2024-01-10'),
      shareholderId: alice,
      shareClassId: classId,
      quantity: 1,
      ...overrides,
    });
    const count = (id: string) => prisma.registerEntry.count({ where: { coopId: id } });

    beforeAll(async () => {
      ({ coopId, classId } = await newCoop({ initialised: true }));
      alice = (await createTestShareholder(prisma, coopId)).id;
      bob = (await createTestShareholder(prisma, coopId)).id;
      const b = await newCoop();
      other = { ...b, shareholderId: (await createTestShareholder(prisma, b.coopId)).id };
    });

    it('rejects a first entry that does not start at sequence 1', async () => {
      await expect(
        prisma.registerEntry.create({
          data: {
            ...issue(),
            coopId,
            sequenceNumber: 2,
            previousHash: null,
            entryHash: HASH_A,
            recordedAt: at('2024-01-10'),
            actorType: 'SYSTEM',
            origin: 'LIVE',
            sourceType: 'MANUAL',
          },
        }),
      ).rejects.toThrow(/must have sequence 1 and no previousHash/);
      expect(await count(coopId)).toBe(0);
    });

    it('rejects a shareholder, a counterparty and a share class of another coop', async () => {
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ shareholderId: other.shareholderId })]),
      ).rejects.toThrow(/shareholder \S+ does not belong to coop/);
      await expect(
        insertChainedEntries(prisma, coopId, [
          issue({ entryType: 'TRANSFER', counterpartyShareholderId: other.shareholderId }),
        ]),
      ).rejects.toThrow(/counterparty \S+ does not belong to coop/);
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ shareClassId: other.classId })]),
      ).rejects.toThrow(/share class \S+ does not belong to coop/);
      expect(await count(coopId)).toBe(0);
    });

    it('rejects a sequence gap, a wrong previousHash and an earlier recordedAt', async () => {
      const [first] = await insertChainedEntries(prisma, coopId, [issue()]);
      const next = {
        ...issue(),
        coopId,
        sequenceNumber: 2,
        previousHash: first.entryHash,
        entryHash: HASH_A,
        recordedAt: new Date(first.recordedAt.getTime() + 1000),
        actorType: 'SYSTEM' as const,
        origin: 'LIVE' as const,
        sourceType: 'MANUAL' as const,
      };

      await expect(
        prisma.registerEntry.create({ data: { ...next, sequenceNumber: 3 } }),
      ).rejects.toThrow(/register sequence 3 for coop \S+ must be 2/);
      await expect(
        prisma.registerEntry.create({ data: { ...next, previousHash: HASH_B } }),
      ).rejects.toThrow(/does not link to the previous entryHash/);
      await expect(
        prisma.registerEntry.create({ data: { ...next, previousHash: null } }),
      ).rejects.toThrow(/does not link to the previous entryHash/);
      await expect(
        prisma.registerEntry.create({
          data: { ...next, recordedAt: new Date(first.recordedAt.getTime() - 1) },
        }),
      ).rejects.toThrow(/is recorded before the previous entry/);
      expect(await count(coopId)).toBe(1);

      // the same row with the right values is accepted, so each rejection had one cause
      await prisma.registerEntry.create({ data: next });
      expect(await count(coopId)).toBe(2);
    });

    it('rejects a CORRECTION of another coop, of a CORRECTION, and a second one', async () => {
      const [foreign] = await insertChainedEntries(prisma, other.coopId, [
        issue({ shareholderId: other.shareholderId, shareClassId: other.classId }),
      ]);
      const correction = (correctsEntryId: string) =>
        issue({ entryType: 'CORRECTION', quantity: 0, correctsEntryId });

      await expect(insertChainedEntries(prisma, coopId, [correction(foreign.id)])).rejects.toThrow(
        /correction target \S+ is not an entry of coop/,
      );
      await expect(
        insertChainedEntries(prisma, coopId, [correction('no-such-entry')]),
      ).rejects.toThrow(/correction target \S+ is not an entry of coop/);

      const before = await count(coopId);
      const [target] = await insertChainedEntries(prisma, coopId, [issue()]);
      const [first] = await insertChainedEntries(prisma, coopId, [correction(target.id)]);
      await expect(insertChainedEntries(prisma, coopId, [correction(first.id)])).rejects.toThrow(
        /a CORRECTION entry cannot itself be corrected/,
      );
      await expect(
        insertChainedEntries(prisma, coopId, [correction(target.id)]),
      ).rejects.toMatchObject({ code: 'P2002' });
      expect(await count(coopId)).toBe(before + 2);
    });

    it('enforces the CHECK constraints on entries', async () => {
      const before = await count(coopId);
      const parties = /register_entries_transfer_parties_check/;
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ entryType: 'TRANSFER' })]),
      ).rejects.toThrow(parties);
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ counterpartyShareholderId: bob })]),
      ).rejects.toThrow(parties);
      await expect(
        insertChainedEntries(prisma, coopId, [
          issue({ entryType: 'TRANSFER', counterpartyShareholderId: alice }),
        ]),
      ).rejects.toThrow(parties);
      await expect(insertChainedEntries(prisma, coopId, [issue({ quantity: -1 })])).rejects.toThrow(
        /register_entries_non_negative_check/,
      );
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ actorType: 'USER' })]),
      ).rejects.toThrow(/register_entries_actor_check/);
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ actorUserId: 'user-1' })]),
      ).rejects.toThrow(/register_entries_actor_check/);
      await expect(
        insertChainedEntries(prisma, coopId, [issue({ entryType: 'CORRECTION' })]),
      ).rejects.toThrow(/register_entries_correction_target_check/);
      expect(await count(coopId)).toBe(before);

      // the valid forms of the same rows are accepted
      await insertChainedEntries(prisma, coopId, [
        issue({ entryType: 'TRANSFER', counterpartyShareholderId: bob }),
        issue({ actorType: 'USER', actorUserId: 'user-1' }),
      ]);
      expect(await count(coopId)).toBe(before + 2);
    });

    it('register_extracts: no UPDATE, scope matches shareholderId, DELETE is allowed', async () => {
      const base = {
        coopId,
        asOf: day('2024-12-31'),
        language: 'nl',
        content: { members: [] },
        contentHash: HASH_A,
        lastSequenceNumber: 0,
      };
      const full = await prisma.registerExtract.create({ data: { ...base, scope: 'FULL' } });
      const member = await prisma.registerExtract.create({
        data: { ...base, scope: 'MEMBER', shareholderId: alice },
      });

      await expect(
        prisma.registerExtract.update({ where: { id: full.id }, data: { language: 'fr' } }),
      ).rejects.toThrow(/register_extracts is append-only/);
      await expect(
        prisma.$executeRaw`UPDATE "register_extracts" SET "contentHash" = ${HASH_B} WHERE "id" = ${member.id}`,
      ).rejects.toThrow(/register_extracts is append-only/);
      expect(
        await prisma.registerExtract.findUniqueOrThrow({ where: { id: full.id } }),
      ).toMatchObject({ language: 'nl', contentHash: HASH_A });

      const scope = /register_extracts_scope_check/;
      await expect(
        prisma.registerExtract.create({ data: { ...base, scope: 'MEMBER' } }),
      ).rejects.toThrow(scope);
      await expect(
        prisma.registerExtract.create({ data: { ...base, scope: 'FULL', shareholderId: alice } }),
      ).rejects.toThrow(scope);
      await expect(
        prisma.registerExtract.create({ data: { ...base, scope: 'FULL', contentHash: 'ABC' } }),
      ).rejects.toThrow(/register_extracts_hash_check/);

      await prisma.registerExtract.delete({ where: { id: full.id } });
      await prisma.registerExtract.delete({ where: { id: member.id } });
      expect(await prisma.registerExtract.count({ where: { coopId } })).toBe(0);
    });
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
