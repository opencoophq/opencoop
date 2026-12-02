const client = {
  set: jest.fn(),
  get: jest.fn(),
  del: jest.fn(),
  on: jest.fn(),
  quit: jest.fn(),
  disconnect: jest.fn(),
  status: 'ready',
};
jest.mock('ioredis', () => ({ __esModule: true, default: jest.fn(() => client) }));

import {
  RedisStripeEventDedup,
  STRIPE_EVENT_DONE_TTL_SECONDS,
  STRIPE_EVENT_PROCESSING_TTL_SECONDS,
} from './stripe-event-dedup';

describe('RedisStripeEventDedup', () => {
  const dedup = new RedisStripeEventDedup();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn((dedup as any).logger, 'warn').mockImplementation(() => undefined);
  });

  it('claims a new event id with a short processing marker (SET NX EX 120)', async () => {
    client.set.mockResolvedValue('OK');

    await expect(dedup.claim('evt_1')).resolves.toBe('claimed');
    expect(client.set).toHaveBeenCalledWith(
      'stripe:event:evt_1',
      'processing',
      'EX',
      STRIPE_EVENT_PROCESSING_TTL_SECONDS,
      'NX',
    );
    expect(STRIPE_EVENT_PROCESSING_TTL_SECONDS).toBe(120);
    expect(client.get).not.toHaveBeenCalled();
  });

  it('reports done for an event an earlier delivery finished', async () => {
    client.set.mockResolvedValue(null);
    client.get.mockResolvedValue('done');
    await expect(dedup.claim('evt_1')).resolves.toBe('done');
  });

  it('reports in_flight for an event another delivery is processing', async () => {
    client.set.mockResolvedValue(null);
    client.get.mockResolvedValue('processing');
    await expect(dedup.claim('evt_1')).resolves.toBe('in_flight');
  });

  it('fails open when Redis is down: the handlers are idempotent', async () => {
    client.set.mockRejectedValue(new Error('ECONNREFUSED redis.internal:6379'));
    await expect(dedup.claim('evt_1')).resolves.toBe('claimed');
  });

  it('marks an event done for 7 days and swallows Redis errors', async () => {
    client.set.mockResolvedValue('OK');
    await dedup.complete('evt_1');
    expect(client.set).toHaveBeenCalledWith(
      'stripe:event:evt_1',
      'done',
      'EX',
      STRIPE_EVENT_DONE_TTL_SECONDS,
    );
    expect(STRIPE_EVENT_DONE_TTL_SECONDS).toBe(7 * 24 * 60 * 60);

    client.set.mockRejectedValue(new Error('down'));
    await expect(dedup.complete('evt_1')).resolves.toBeUndefined();
  });

  it('releases with DEL and swallows Redis errors', async () => {
    client.del.mockResolvedValue(1);
    await dedup.release('evt_1');
    expect(client.del).toHaveBeenCalledWith('stripe:event:evt_1');

    client.del.mockRejectedValue(new Error('down'));
    await expect(dedup.release('evt_1')).resolves.toBeUndefined();
  });
});
