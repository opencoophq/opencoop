// The PDF is not under test here; only the logged row is. The pdf-templates package is
// mocked for the same reason (only types are read from it in this spec).
jest.mock('@react-pdf/renderer', () => ({
  renderToBuffer: jest.fn(async () => Buffer.from('%PDF-test')),
}));
jest.mock('@opencoop/pdf-templates', () => ({ RegisterExtract: function RegisterExtract() {} }));

import type { RegisterExtractContent } from '@opencoop/pdf-templates';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { canonicalJson, registerExtractHash } from './register-extract';
import { PSEUDONYM_LABELS } from './register-extract-pseudonymise';
import { RegisterExtractRetentionService } from './register-extract-retention.service';
import { RegisterSyncService } from './register-sync.service';
import { RegisterService } from './register.service';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const at = (iso: string) => new Date(`${iso}T10:00:00.000Z`);
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

/** The content with every name and identity blanked: what pseudonymisation must not change. */
function withoutPersonalData(content: unknown) {
  return canonicalJson(
    JSON.parse(
      JSON.stringify(content, (key, value) =>
        key === 'identity' ? null : key === 'name' && typeof value === 'string' ? '' : value,
      ),
    ),
  );
}

describeDb('register_extracts retention and pseudonymisation (database)', () => {
  let prisma: PrismaClient;
  let register: RegisterService;
  let retention: RegisterExtractRetentionService;
  const coopIds: string[] = [];

  beforeAll(() => {
    prisma = createTestPrisma();
    const db = prisma as unknown as PrismaService;
    const holdings = new HoldingsAsOfService(db);
    register = new RegisterService(db, holdings, new RegisterSyncService(db, holdings));
    retention = new RegisterExtractRetentionService(db);
  });

  afterAll(async () => {
    const inCoops = { coopId: { in: coopIds } };
    await prisma.payment.deleteMany({ where: inCoops });
    await prisma.registration.deleteMany({ where: inCoops });
    await prisma.shareTransfer.deleteMany({ where: inCoops });
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  async function newCoop() {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    return coop.id;
  }

  /** A fake member with a name, a city and a paid BUY of 4 shares on 2024-01-10. */
  async function memberWithShares(
    coopId: string,
    classId: string,
    person: { firstName: string; lastName: string; memberNumber: number; city: string },
  ) {
    const s = await prisma.shareholder.create({
      data: {
        coopId,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: person.firstName,
        lastName: person.lastName,
        memberNumber: person.memberNumber,
        address: { street: 'Teststraat', number: '1', postalCode: '9000', city: person.city },
      },
    });
    const lot = await prisma.registration.create({
      data: {
        coopId,
        shareholderId: s.id,
        shareClassId: classId,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 4,
        pricePerShare: 10,
        totalAmount: 40,
        registerDate: at('2024-01-10'),
      },
    });
    await prisma.payment.create({
      data: { coopId, registrationId: lot.id, amount: 40, bankDate: at('2024-01-12') },
    });
    return { id: s.id, lotId: lot.id };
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
        totalAmount: quantity * 10,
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
      pricePerShare: 10,
      totalAmount: quantity * 10,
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
    for (const registrationId of [sell.id, transferIn.id]) {
      await prisma.payment.create({
        data: { coopId, registrationId, amount: quantity * 10, bankDate: date },
      });
    }
  }

  /** Anna (no. 1, Gent) transfers 1 share to Bob (no. 2, Antwerpen); register backfilled. */
  async function coopWithTransfer() {
    const coopId = await newCoop();
    const classId = (await createTestShareClass(prisma, coopId)).id;
    const anna = await memberWithShares(coopId, classId, {
      firstName: 'Anna',
      lastName: 'Testperson',
      memberNumber: 1,
      city: 'Gent',
    });
    const bob = await memberWithShares(coopId, classId, {
      firstName: 'Bob',
      lastName: 'Voorbeeld',
      memberNumber: 2,
      city: 'Antwerpen',
    });
    await transfer(coopId, classId, anna.id, bob.id, anna.lotId, 1, at('2024-06-01'));
    const db = prisma as unknown as PrismaService;
    await new RegisterSyncService(db, new HoldingsAsOfService(db)).syncCoop(coopId, 'BACKFILL');
    // As the backfill CLI does after a clean run: extracts need an initialised register.
    await prisma.coop.update({
      where: { id: coopId },
      data: { registerInitialisedAt: new Date() },
    });
    return { coopId, anna: anna.id, bob: bob.id };
  }

  const extract = (coopId: string, shareholderId?: string) =>
    register.generateExtract(coopId, { asOf: '2024-12-31', locale: 'nl', shareholderId }, 'u-1');

  const row = (id: string) => prisma.registerExtract.findUniqueOrThrow({ where: { id } });
  const contentOf = async (id: string) =>
    (await row(id)).content as unknown as RegisterExtractContent;

  describe('schema', () => {
    let coopId: string;
    let base: {
      coopId: string;
      scope: 'FULL';
      asOf: Date;
      language: string;
      content: object;
      contentHash: string;
      lastSequenceNumber: number;
    };

    beforeAll(async () => {
      coopId = await newCoop();
      await createTestShareholder(prisma, coopId);
      base = {
        coopId,
        scope: 'FULL',
        asOf: day('2024-12-31'),
        language: 'nl',
        content: { members: [] },
        contentHash: HASH_A,
        lastSequenceNumber: 0,
      };
    });

    it('accepts both pseudonymisation columns set, or neither', async () => {
      const plain = await prisma.registerExtract.create({ data: base });
      expect(plain).toMatchObject({ pseudonymisedAt: null, originalContentHash: null });
      const done = await prisma.registerExtract.create({
        data: { ...base, pseudonymisedAt: new Date(), originalContentHash: HASH_B },
      });
      expect(done.originalContentHash).toBe(HASH_B);
    });

    it('rejects one pseudonymisation column without the other', async () => {
      const check = /register_extracts_pseudonymised_check/;
      await expect(
        prisma.registerExtract.create({ data: { ...base, pseudonymisedAt: new Date() } }),
      ).rejects.toThrow(check);
      await expect(
        prisma.registerExtract.create({ data: { ...base, originalContentHash: HASH_B } }),
      ).rejects.toThrow(check);
    });

    it('rejects an original fingerprint that is not 64 lowercase hex', async () => {
      await expect(
        prisma.registerExtract.create({
          data: { ...base, pseudonymisedAt: new Date(), originalContentHash: 'B'.repeat(64) },
        }),
      ).rejects.toThrow(/register_extracts_pseudonymised_check/);
    });

    it('still rejects a plain UPDATE, also of the new columns', async () => {
      const row = await prisma.registerExtract.create({ data: base });
      await expect(
        prisma.registerExtract.update({
          where: { id: row.id },
          data: { pseudonymisedAt: new Date(), originalContentHash: HASH_B },
        }),
      ).rejects.toThrow(/register_extracts is append-only/);
    });
  });

  describe('purgeExpired', () => {
    const NOW = new Date('2036-06-15T12:00:00.000Z');
    const TEN_YEARS_AGO = new Date('2026-06-15T12:00:00.000Z');
    let coopA: string;
    let coopB: string;
    let ids: { expired: string; boundary: string; recent: string; otherCoop: string };

    const oldRow = (coopId: string, createdAt: Date) =>
      prisma.registerExtract.create({
        data: {
          coopId,
          scope: 'FULL',
          asOf: day('2020-12-31'),
          language: 'nl',
          content: { members: [] },
          contentHash: HASH_A,
          lastSequenceNumber: 0,
          createdAt,
        },
      });

    beforeAll(async () => {
      coopA = await newCoop();
      coopB = await newCoop();
      ids = {
        expired: (await oldRow(coopA, new Date(TEN_YEARS_AGO.getTime() - 1))).id,
        boundary: (await oldRow(coopA, TEN_YEARS_AGO)).id,
        recent: (await oldRow(coopA, new Date('2030-01-01T00:00:00Z'))).id,
        otherCoop: (await oldRow(coopB, new Date('2020-01-01T00:00:00Z'))).id,
      };
    });

    const remaining = async () =>
      (
        await prisma.registerExtract.findMany({
          where: { id: { in: Object.values(ids) } },
          select: { id: true },
        })
      )
        .map((r) => r.id)
        .sort();

    it('dry run counts the rows older than 10 years and deletes nothing', async () => {
      const result = await retention.purgeExpired({ coopId: coopA, now: NOW, dryRun: true });
      expect(result).toEqual({
        cutoff: TEN_YEARS_AGO,
        dryRun: true,
        total: 1,
        byCoop: [{ coopId: coopA, count: 1 }],
      });
      expect(await remaining()).toEqual(Object.values(ids).sort());
    });

    it("deletes only that coop's rows older than 10 years, then nothing", async () => {
      const result = await retention.purgeExpired({ coopId: coopA, now: NOW, dryRun: false });
      expect(result).toMatchObject({ total: 1, byCoop: [{ coopId: coopA, count: 1 }] });
      expect(await remaining()).toEqual([ids.boundary, ids.recent, ids.otherCoop].sort());

      const again = await retention.purgeExpired({ coopId: coopA, now: NOW, dryRun: false });
      expect(again).toMatchObject({ total: 0, byCoop: [] });
    });

    it('without a coop, purges every coop', async () => {
      const result = await retention.purgeExpired({ now: NOW, dryRun: false });
      expect(result.byCoop).toContainEqual({ coopId: coopB, count: 1 });
      expect(await remaining()).toEqual([ids.boundary, ids.recent].sort());
    });
  });

  describe('pseudonymiseShareholder', () => {
    let coopId: string;
    let anna: string;
    let bob: string;
    let otherCoopId: string;
    let ext: { full: string; anna: string; bob: string; other: string };
    let before: Record<string, { contentHash: string; content: unknown; createdAt: Date }>;
    const FIRST = new Date('2026-12-01T09:00:00.000Z');
    const LATER = new Date('2027-03-01T09:00:00.000Z');

    beforeAll(async () => {
      ({ coopId, anna, bob } = await coopWithTransfer());
      const other = await coopWithTransfer();
      otherCoopId = other.coopId;
      ext = {
        full: (await extract(coopId)).extractId,
        anna: (await extract(coopId, anna)).extractId,
        bob: (await extract(coopId, bob)).extractId,
        other: (await extract(otherCoopId)).extractId,
      };
      before = {};
      for (const id of Object.values(ext)) before[id] = await row(id);
    });

    it('refuses a shareholder of another coop', async () => {
      await expect(
        retention.pseudonymiseShareholder({
          coopId: otherCoopId,
          shareholderId: anna,
          dryRun: true,
        }),
      ).rejects.toThrow(/not found/i);
    });

    it('dry run reports the extracts it would change and writes nothing', async () => {
      const result = await retention.pseudonymiseShareholder({
        coopId,
        shareholderId: anna,
        dryRun: true,
        now: FIRST,
      });
      expect(result).toMatchObject({
        dryRun: true,
        scanned: 3,
        memberBlocks: 2, // the FULL extract and Anna's own
        counterparties: 2, // Bob's transfer line, in the FULL extract and in Bob's own
      });
      expect([...result.changedExtractIds].sort()).toEqual([ext.full, ext.anna, ext.bob].sort());
      for (const id of Object.values(ext)) {
        expect((await row(id)).contentHash).toBe(before[id].contentHash);
      }
    });

    it("replaces Anna's data in place and keeps everything else", async () => {
      const result = await retention.pseudonymiseShareholder({
        coopId,
        shareholderId: anna,
        dryRun: false,
        now: FIRST,
      });
      expect(result.changedExtractIds).toHaveLength(3);

      for (const id of [ext.full, ext.anna, ext.bob]) {
        const after = await row(id);
        expect(after.id).toBe(id);
        expect(after.createdAt).toEqual(before[id].createdAt);
        expect(after.originalContentHash).toBe(before[id].contentHash);
        expect(after.pseudonymisedAt).toEqual(FIRST);
        expect(after.contentHash).not.toBe(before[id].contentHash);
        expect(after.contentHash).toBe(
          registerExtractHash(after.content as unknown as RegisterExtractContent),
        );
        // Amounts, dates, numbers, quantities, classes: byte-identical.
        expect(withoutPersonalData(after.content)).toBe(withoutPersonalData(before[id].content));
        expect(JSON.stringify(after.content)).not.toMatch(/Anna|Testperson|Gent/);
      }

      const full = await contentOf(ext.full);
      expect(full.members.map((m) => [m.memberNumber, m.identity.name])).toEqual([
        [1, PSEUDONYM_LABELS.nl],
        [2, 'Bob Voorbeeld'],
      ]);
      expect(full.members[1].identity.residence).toBe('Antwerpen');
      const bobLine = full.members[1].history.find((l) => l.counterparty);
      expect(bobLine?.counterparty).toEqual({ memberNumber: 1, name: PSEUDONYM_LABELS.nl });
      expect((await contentOf(ext.anna)).members[0].identity.name).toBe(PSEUDONYM_LABELS.nl);
      expect((await contentOf(ext.bob)).members[0].identity.name).toBe('Bob Voorbeeld');

      // The other coop's extract is untouched.
      expect(await row(ext.other)).toMatchObject({
        contentHash: before[ext.other].contentHash,
        pseudonymisedAt: null,
        originalContentHash: null,
      });
    });

    it('a second run changes nothing', async () => {
      const snapshot = await prisma.registerExtract.findMany({
        where: { coopId },
        orderBy: { id: 'asc' },
      });
      const result = await retention.pseudonymiseShareholder({
        coopId,
        shareholderId: anna,
        dryRun: false,
        now: LATER,
      });
      expect(result.changedExtractIds).toEqual([]);
      expect(
        await prisma.registerExtract.findMany({ where: { coopId }, orderBy: { id: 'asc' } }),
      ).toEqual(snapshot);
    });

    it('a second member erased later keeps the first original fingerprint and date', async () => {
      const annaDone = await row(ext.full);
      const result = await retention.pseudonymiseShareholder({
        coopId,
        shareholderId: bob,
        dryRun: false,
        now: LATER,
      });
      expect([...result.changedExtractIds].sort()).toEqual([ext.full, ext.anna, ext.bob].sort());

      const full = await row(ext.full);
      expect(full.originalContentHash).toBe(before[ext.full].contentHash);
      expect(full.pseudonymisedAt).toEqual(FIRST);
      expect(full.contentHash).not.toBe(annaDone.contentHash);
      expect(JSON.stringify(full.content)).not.toMatch(/Anna|Bob|Gent|Antwerpen/);
      expect(withoutPersonalData(full.content)).toBe(withoutPersonalData(before[ext.full].content));
    });

    it('verify finds a pseudonymised extract by its printed fingerprint, in this coop only', async () => {
      const printed = before[ext.full].contentHash;
      const out = await register.verifyExtract(coopId, printed);
      expect(out).toEqual({
        found: true,
        extract: expect.objectContaining({
          id: ext.full,
          scope: 'FULL',
          createdAt: before[ext.full].createdAt,
          pseudonymisedAt: FIRST,
          contentReproducible: false,
        }),
      });

      const stored = (await row(ext.full)).contentHash;
      expect((await register.verifyExtract(coopId, stored)).extract).toMatchObject({
        id: ext.full,
        contentReproducible: true,
      });
      // The other coop's fixture prints the same content, so the same fingerprint: it
      // finds its own, untouched row and never this coop's.
      expect((await register.verifyExtract(otherCoopId, printed)).extract).toMatchObject({
        id: ext.other,
        pseudonymisedAt: null,
        contentReproducible: true,
      });
      expect(await register.verifyExtract(otherCoopId, stored)).toEqual({ found: false });
    });
  });
});
