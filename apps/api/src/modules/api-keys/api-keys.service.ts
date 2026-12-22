import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { ApiKeyScope } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ApiKeysService {
  private lastUsedCache = new Map<string, number>();

  constructor(private readonly prisma: PrismaService) {}

  async create(
    userId: string,
    coopId: string,
    name: string,
    scope: ApiKeyScope = ApiKeyScope.READ_ONLY,
  ) {
    return this.insertKey({ userId, coopId, name, scope });
  }

  /**
   * A platform key spans all coops (coopId null). It is always READ_ONLY: the API
   * forces it here, and the api_keys_platform_read_only CHECK refuses anything else.
   */
  async createPlatformKey(userId: string, name: string) {
    return this.insertKey({ userId, coopId: null, name, scope: ApiKeyScope.READ_ONLY });
  }

  private async insertKey(data: {
    userId: string;
    coopId: string | null;
    name: string;
    scope: ApiKeyScope;
  }) {
    const rawKey = 'oc_' + randomBytes(20).toString('hex');
    const keyHash = createHash('sha256').update(rawKey).digest('hex');
    const prefix = rawKey.substring(0, 11);

    const apiKey = await this.prisma.apiKey.create({
      data: { keyHash, prefix, ...data },
      select: { id: true, prefix: true, name: true, scope: true, createdAt: true },
    });

    return { ...apiKey, rawKey };
  }

  async validate(rawKey: string): Promise<{
    userId: string;
    coopId: string | null;
    apiKeyId: string;
    scope: ApiKeyScope;
  } | null> {
    const keyHash = createHash('sha256').update(rawKey).digest('hex');

    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      include: { user: { select: { id: true, role: true, emailVerified: true } } },
    });

    if (!apiKey || apiKey.revokedAt) return null;

    const { user, coopId } = apiKey;
    // Same rule as JwtStrategy: no access before the owner has proven the address.
    if (!user.emailVerified) return null;
    if (coopId === null) {
      // A platform key lives only while its owner is a SYSTEM_ADMIN. A demotion kills it.
      if (user.role !== 'SYSTEM_ADMIN') return null;
    } else if (user.role === 'COOP_ADMIN') {
      const membership = await this.prisma.coopAdmin.findFirst({
        where: { userId: apiKey.userId, coopId },
      });
      if (!membership) return null;
    } else if (user.role !== 'SYSTEM_ADMIN') {
      return null;
    }

    this.touchLastUsed(apiKey.id);
    return {
      userId: apiKey.userId,
      coopId,
      apiKeyId: apiKey.id,
      scope: apiKey.scope,
    };
  }

  async findByUser(userId: string, coopId: string, isSystemAdmin = false) {
    return this.prisma.apiKey.findMany({
      where: {
        coopId,
        revokedAt: null,
        ...(!isSystemAdmin ? { userId } : {}),
      },
      select: {
        id: true,
        prefix: true,
        name: true,
        scope: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revoke(keyId: string, userId: string, isSystemAdmin = false) {
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id: keyId },
      select: { id: true, userId: true },
    });

    if (!apiKey) throw new NotFoundException('API key not found');
    if (!isSystemAdmin && apiKey.userId !== userId) {
      throw new ForbiddenException("Cannot revoke another user's key");
    }

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date() },
    });
  }

  /** Live platform keys of every system admin. Never returns the key hash. */
  async findPlatformKeys() {
    return this.prisma.apiKey.findMany({
      where: { coopId: null, revokedAt: null },
      select: {
        id: true,
        prefix: true,
        name: true,
        scope: true,
        userId: true,
        createdAt: true,
        lastUsedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Revokes a platform key. A coop key id is "not found" here; use the coop route. */
  async revokePlatformKey(keyId: string) {
    const { count } = await this.prisma.apiKey.updateMany({
      where: { id: keyId, coopId: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException('API key not found');
  }

  /** Debounced lastUsedAt update -- at most once per minute per key */
  private touchLastUsed(keyId: string) {
    const now = Date.now();
    const lastTouch = this.lastUsedCache.get(keyId) ?? 0;
    if (now - lastTouch < 60_000) return;

    this.lastUsedCache.set(keyId, now);
    this.prisma.apiKey
      .update({ where: { id: keyId }, data: { lastUsedAt: new Date() } })
      .catch(() => {}); // fire-and-forget
  }
}
