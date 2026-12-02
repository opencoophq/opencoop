import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private client: Redis;

  constructor(private configService: ConfigService) {
    this.client = new Redis(
      this.configService.get<string>('REDIS_URL') || 'redis://localhost:6379',
    );
  }

  async setChallenge(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.setex(key, ttlSeconds, value);
  }

  async getChallenge(key: string): Promise<string | null> {
    // GETDEL reads and deletes in one step, so a challenge cannot be replayed.
    return this.client.getdel(key);
  }

  /** Reads a value without deleting it. */
  async peek(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /**
   * Sets `key` only if it does not exist yet. True for the first caller, false for every
   * later one until the key expires. Used to make a value single-use.
   */
  async claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.client.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
