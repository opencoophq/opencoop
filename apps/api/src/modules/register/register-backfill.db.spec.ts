import { PrismaClient } from '@opencoop/database';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { runRegisterBackfill } from './register-backfill';
import { RegisterSyncService } from './register-sync.service';
import { insertChainedEntries } from './register-test-utils';

const MIGRATION = path.resolve(
  __dirname,
  '../../../../../packages/database/prisma/migrations/20261129121000_register_initialised_at/migration.sql',
);
const at = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describeDb('Register backfill and the initialisation marker (database)', () => {
  let prisma: PrismaClient;
  let sync: RegisterSyncService;
  const coopIds: string[] = [];
  const quiet = { log: () => undefined, error: () => undefined };

  /** A coop with one paid purchase: the backfill reconciles it cleanly. */
  async function paidCoop() {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    const cls = await createTestShareClass(prisma, coop.id);
    const sh = await createTestShareholder(prisma, coop.id);
    const buy = await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: sh.id,
        shareClassId: cls.id,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 2,
        pricePerShare: 25,
        totalAmount: 50,
        registerDate: at('2024-01-10'),
      },
    });
    await prisma.payment.create({
      data: { coopId: coop.id, registrationId: buy.id, amount: 50, bankDate: at('2024-01-12') },
    });
    return { coop, cls, sh };
  }

  const marker = async (coopId: string) =>
    (await prisma.coop.findUniqueOrThrow({ where: { id: coopId } })).registerInitialisedAt;

  beforeAll(() => {
    prisma = createTestPrisma();
    const db = prisma as unknown as PrismaService;
    sync = new RegisterSyncService(db, new HoldingsAsOfService(db));
  });

  afterAll(async () => {
    const inCoops = { coopId: { in: coopIds } };
    await prisma.payment.deleteMany({ where: inCoops });
    await prisma.registration.deleteMany({ where: inCoops });
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  it('a dry run sets no marker; the real run sets it; a second run keeps the first timestamp', async () => {
    const { coop } = await paidCoop();

    const dry = await runRegisterBackfill(prisma, sync, { coop: coop.slug, dryRun: true }, quiet);
    expect(dry).toBe(0);
    expect(await marker(coop.id)).toBeNull();
    expect(await prisma.registerEntry.count({ where: { coopId: coop.id } })).toBe(0);

    expect(await runRegisterBackfill(prisma, sync, { coop: coop.slug, dryRun: false }, quiet)).toBe(
      0,
    );
    const first = await marker(coop.id);
    expect(first).toBeInstanceOf(Date);
    expect(await prisma.registerEntry.count({ where: { coopId: coop.id } })).toBe(2);

    expect(await runRegisterBackfill(prisma, sync, { coop: coop.slug, dryRun: false }, quiet)).toBe(
      0,
    );
    expect(await marker(coop.id)).toEqual(first);
    expect(await prisma.registerEntry.count({ where: { coopId: coop.id } })).toBe(2);
  });

  it('initialises a coop without registrations: zero entries, marker set', async () => {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);

    expect(await runRegisterBackfill(prisma, sync, { coop: coop.slug, dryRun: false }, quiet)).toBe(
      0,
    );
    expect(await marker(coop.id)).toBeInstanceOf(Date);
    expect(await prisma.registerEntry.count({ where: { coopId: coop.id } })).toBe(0);
  });

  it('a mismatch blocks the marker (entries stay); after fixing the source rows a rerun sets it', async () => {
    const { coop, cls, sh } = await paidCoop();
    // Known gap: a legacy transfer without toShareholderId. The recipient's shares are
    // missing from the register, so the reconciliation flags the recipient.
    const recipient = await createTestShareholder(prisma, coop.id);
    const lot = await prisma.registration.findFirstOrThrow({ where: { coopId: coop.id } });
    await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: sh.id,
        shareClassId: cls.id,
        type: 'SELL',
        status: 'COMPLETED',
        quantity: 1,
        pricePerShare: 25,
        totalAmount: 25,
        registerDate: at('2024-03-01'),
        processedAt: at('2024-03-01'),
        sellsRegistrationId: lot.id,
      },
    });
    await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: recipient.id,
        shareClassId: cls.id,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 1,
        pricePerShare: 25,
        totalAmount: 25,
        registerDate: at('2024-03-01'),
        fromShareholderId: sh.id,
      },
    });

    const lines: string[] = [];
    const code = await runRegisterBackfill(
      prisma,
      sync,
      { coop: coop.slug, dryRun: false },
      { log: (l) => lines.push(l), error: (l) => lines.push(l) },
    );
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('MISMATCH');
    expect(await prisma.registerEntry.count({ where: { coopId: coop.id } })).toBeGreaterThan(0);
    expect(await marker(coop.id)).toBeNull();

    // Strict by design: no override. The operator completes the transfer's source rows
    // as the transfer flow writes them (recipient on the SELL, synthetic payments on
    // both rows) and runs again.
    const sell = await prisma.registration.findFirstOrThrow({
      where: { coopId: coop.id, type: 'SELL' },
    });
    const transferIn = await prisma.registration.findFirstOrThrow({
      where: { coopId: coop.id, shareholderId: recipient.id },
    });
    await prisma.registration.update({
      where: { id: sell.id },
      data: { toShareholderId: recipient.id },
    });
    await prisma.payment.createMany({
      data: [sell, transferIn].map((r) => ({
        coopId: coop.id,
        registrationId: r.id,
        amount: 25,
        bankDate: at('2024-03-01'),
      })),
    });
    const rerun: string[] = [];
    const again = await runRegisterBackfill(
      prisma,
      sync,
      { coop: coop.slug, dryRun: false },
      { log: (l) => rerun.push(l), error: (l) => rerun.push(l) },
    );
    expect(rerun.join('\n')).toContain('reconciliation ok');
    expect(again).toBe(0);
    expect(await marker(coop.id)).toBeInstanceOf(Date);
  });

  it('the migration marks coops that already have entries with their first recordedAt', async () => {
    const withEntries = await paidCoop();
    const without = await paidCoop();
    const alreadySet = await paidCoop();
    const earlier = new Date('2019-06-01T08:00:00.000Z');
    await prisma.coop.update({
      where: { id: alreadySet.coop.id },
      data: { registerInitialisedAt: earlier },
    });
    const entry = (shareholderId: string, shareClassId: string, recordedAt: Date) => ({
      entryType: 'ISSUE' as const,
      effectiveDate: day('2024-01-10'),
      recordedAt,
      shareholderId,
      shareClassId,
      quantity: 2,
      amount: 50,
      paidInAmount: 0,
      pricePerShare: 25,
    });
    await insertChainedEntries(prisma, withEntries.coop.id, [
      entry(withEntries.sh.id, withEntries.cls.id, new Date('2021-02-03T04:05:06.789Z')),
      entry(withEntries.sh.id, withEntries.cls.id, new Date('2022-02-03T04:05:06.789Z')),
    ]);
    await insertChainedEntries(prisma, alreadySet.coop.id, [
      entry(alreadySet.sh.id, alreadySet.cls.id, new Date('2021-01-01T00:00:00.000Z')),
    ]);

    const backfill = fs.readFileSync(MIGRATION, 'utf-8').split('-- BACKFILL')[1];
    await prisma.$executeRawUnsafe(backfill);

    expect(await marker(withEntries.coop.id)).toEqual(new Date('2021-02-03T04:05:06.789Z'));
    expect(await marker(without.coop.id)).toBeNull();
    expect(await marker(alreadySet.coop.id)).toEqual(earlier);
  });
});
