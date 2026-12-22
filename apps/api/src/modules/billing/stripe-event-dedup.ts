import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export const STRIPE_EVENT_DEDUP = Symbol('STRIPE_EVENT_DEDUP');

/** Stripe retries an event for up to 3 days; keep the `done` marker longer than that. */
export const STRIPE_EVENT_DONE_TTL_SECONDS = 7 * 24 * 60 * 60;

/** A crashed run must not block the event for long: the `processing` marker expires. */
export const STRIPE_EVENT_PROCESSING_TTL_SECONDS = 120;

/**
 * - `claimed`: this delivery runs the handler.
 * - `in_flight`: another delivery runs it now; Stripe should retry later.
 * - `done`: an earlier delivery finished it.
 */
export type StripeEventClaim = 'claimed' | 'in_flight' | 'done';

/** Tracks Stripe event ids, so a redelivered event runs its handler once. */
export interface StripeEventDedup {
  claim(eventId: string): Promise<StripeEventClaim>;
  /** Mark the event finished, so later deliveries are acknowledged without a run. */
  complete(eventId: string): Promise<void>;
  /** Drop the claim, so Stripe's retry of a failed event runs the handler again. */
  release(eventId: string): Promise<void>;
}

/** Own ioredis client, so acc and prod each keep their markers in their own Redis. */
@Injectable()
export class RedisStripeEventDedup implements StripeEventDedup, OnModuleDestroy {
  private readonly logger = new Logger(RedisStripeEventDedup.name);
  private readonly client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    // Without a listener ioredis prints every connection error. The message can hold the
    // Redis host, so log a fixed line only, at most once a minute.
    let lastWarning = 0;
    this.client.on('error', () => {
      if (Date.now() - lastWarning < 60_000) return;
      lastWarning = Date.now();
      this.logger.warn('Redis connection error');
    });
  }

  async claim(eventId: string): Promise<StripeEventClaim> {
    try {
      const key = keyFor(eventId);
      const set = await this.client.set(
        key,
        'processing',
        'EX',
        STRIPE_EVENT_PROCESSING_TTL_SECONDS,
        'NX',
      );
      if (set === 'OK') return 'claimed';
      return (await this.client.get(key)) === 'done' ? 'done' : 'in_flight';
    } catch {
      // Fail open: every webhook handler is idempotent, so a repeat run is safe,
      // and refusing events while Redis is down would lose them.
      this.logger.warn('Stripe event dedup unavailable; processing the event');
      return 'claimed';
    }
  }

  async complete(eventId: string): Promise<void> {
    try {
      await this.client.set(keyFor(eventId), 'done', 'EX', STRIPE_EVENT_DONE_TTL_SECONDS);
    } catch {
      this.logger.warn('Stripe event dedup unavailable; could not mark the event done');
    }
  }

  async release(eventId: string): Promise<void> {
    try {
      await this.client.del(keyFor(eventId));
    } catch {
      this.logger.warn('Stripe event dedup unavailable; could not release the event');
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status === 'wait' || this.client.status === 'end') {
      this.client.disconnect();
      return;
    }
    await this.client.quit();
  }
}

function keyFor(eventId: string): string {
  return `stripe:event:${eventId}`;
}
