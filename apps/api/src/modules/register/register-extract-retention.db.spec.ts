import { PrismaClient } from '@opencoop/database';
import {
  createTestCoop,
  createTestPrisma,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describeDb('register_extracts retention and pseudonymisation (database)', () => {
  let prisma: PrismaClient;
  const coopIds: string[] = [];

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  async function newCoop() {
    const coop = await createTestCoop(prisma);
    coopIds.push(coop.id);
    return coop.id;
  }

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
});
