import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export const PONTO_REDIS_STORE = Symbol('PONTO_REDIS_STORE');

/** The two Redis operations Ponto needs: a lock/marker with a TTL, and its safe release. */
export interface PontoRedisStore {
  /** SET key value NX PX ttlMs. True when this call set the key. */
  setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  /** Deletes the key only while it still holds `value`. */
  deleteIfEquals(key: string, value: string): Promise<void>;
  /** DEL key. */
  delete(key: string): Promise<void>;
}

const COMPARE_AND_DELETE = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

/** Own ioredis client from REDIS_URL. lazyConnect: nothing connects until the first command. */
@Injectable()
export class RedisPontoStore implements PontoRedisStore, OnModuleDestroy {
  private readonly logger = new Logger(RedisPontoStore.name);
  private readonly client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    // The error message can hold the Redis host, so log a fixed line, at most once a minute.
    let lastWarning = 0;
    this.client.on('error', () => {
      if (Date.now() - lastWarning < 60_000) return;
      lastWarning = Date.now();
      this.logger.warn('Redis connection error');
    });
  }

  async setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean> {
    const result = await this.client.set(key, value, 'PX', Math.max(1, Math.round(ttlMs)), 'NX');
    return result === 'OK';
  }

  async deleteIfEquals(key: string, value: string): Promise<void> {
    await this.client.eval(COMPARE_AND_DELETE, 1, key, value);
  }

  async delete(key: string): Promise<void> {
    await this.client.del(key);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'wait' || this.client.status === 'end') {
      this.client.disconnect();
      return;
    }
    await this.client.quit();
  }
}
