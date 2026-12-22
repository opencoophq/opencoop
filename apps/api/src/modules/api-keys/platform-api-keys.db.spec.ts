import { PrismaClient } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';
import { ApiKeysService } from './api-keys.service';

describeDb('platform API keys (database)', () => {
  let prisma: PrismaClient;
  let service: ApiKeysService;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    prisma = createTestPrisma();
    service = new ApiKeysService(prisma as never);
  });

  afterAll(async () => {
    // api_keys rows go with their user (ON DELETE CASCADE).
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  async function createUser(role: 'SYSTEM_ADMIN' | 'COOP_ADMIN') {
    const user = await prisma.user.create({
      data: {
        email: `platform-key-${Date.now()}-${createdUserIds.length}@dbtest.invalid`,
        emailVerified: new Date(),
        role,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  const keyRow = (userId: string, coopId: string | null, scope: 'READ_ONLY' | 'READ_WRITE') => ({
    userId,
    coopId,
    scope,
    name: 'db test',
    prefix: 'oc_dbtest00',
    keyHash: `dbtest-${Date.now()}-${Math.random()}`,
  });

  it('refuses to insert a READ_WRITE platform key (CHECK constraint)', async () => {
    const admin = await createUser('SYSTEM_ADMIN');

    await expect(
      prisma.apiKey.create({ data: keyRow(admin.id, null, 'READ_WRITE') }),
    ).rejects.toThrow(/api_keys_platform_read_only/);
  });

  it('refuses to turn a platform key into READ_WRITE (CHECK constraint)', async () => {
    const admin = await createUser('SYSTEM_ADMIN');
    const key = await prisma.apiKey.create({ data: keyRow(admin.id, null, 'READ_ONLY') });

    await expect(
      prisma.apiKey.update({ where: { id: key.id }, data: { scope: 'READ_WRITE' } }),
    ).rejects.toThrow(/api_keys_platform_read_only/);
  });

  it('still accepts a READ_WRITE coop key', async () => {
    const admin = await createUser('SYSTEM_ADMIN');
    const coop = await createTestCoop(prisma);

    await expect(
      prisma.apiKey.create({ data: keyRow(admin.id, coop.id, 'READ_WRITE') }),
    ).resolves.toMatchObject({ coopId: coop.id, scope: 'READ_WRITE' });
  });

  it('creates a read-only platform key that dies when its owner is demoted', async () => {
    const admin = await createUser('SYSTEM_ADMIN');
    const { rawKey } = await service.createPlatformKey(admin.id, 'Marcom');

    await expect(service.validate(rawKey)).resolves.toMatchObject({
      userId: admin.id,
      coopId: null,
      scope: 'READ_ONLY',
    });

    await prisma.user.update({ where: { id: admin.id }, data: { role: 'COOP_ADMIN' } });
    await expect(service.validate(rawKey)).resolves.toBeNull();
  });
});
