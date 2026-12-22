import {
  flushPendingWrite,
  flushPendingWrites,
  hasPendingWrite,
  registerPendingWrite,
} from './pending-writes';

afterEach(() => flushPendingWrites());

it('resolves once every flushed write has settled, even when one fails', async () => {
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => (finish = resolve));
  registerPendingWrite('slow', () => slow);
  registerPendingWrite('fails', () => Promise.reject(new Error('400')));
  let done = false;
  const all = flushPendingWrites().then(() => (done = true));
  await Promise.resolve();
  expect(done).toBe(false);
  finish();
  await all;
  expect(done).toBe(true);
});

it('also waits for a write its timer already sent, until its request settles', async () => {
  let finish!: () => void;
  const request = new Promise<void>((resolve) => (finish = resolve));
  registerPendingWrite('timer', () => request);
  flushPendingWrite('timer'); // the undo window ran out: sent, no longer pending
  expect(hasPendingWrite('timer')).toBe(false);

  let done = false;
  const logoutWait = flushPendingWrites().then(() => (done = true));
  await Promise.resolve();
  await Promise.resolve();
  expect(done).toBe(false);
  finish();
  await logoutWait;
  expect(done).toBe(true);
});

it('a settled write no longer holds up the wait', async () => {
  registerPendingWrite('quick', () => Promise.resolve());
  flushPendingWrite('quick');
  await new Promise((resolve) => setTimeout(resolve, 0));
  await expect(flushPendingWrites()).resolves.toBeUndefined();
});

describe('pending writes', () => {
  it('flushes every pending write on pagehide, once', () => {
    const a = jest.fn();
    const b = jest.fn();
    registerPendingWrite('a', a);
    registerPendingWrite('b', b);

    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(hasPendingWrite('a')).toBe(false);
  });

  it('drops a write that was undone, so it is never sent', () => {
    const write = jest.fn();
    const undo = registerPendingWrite('a', write);
    undo();
    flushPendingWrites();
    expect(write).not.toHaveBeenCalled();
  });

  it('flushes one write by key and leaves the others pending', () => {
    const a = jest.fn();
    const b = jest.fn();
    registerPendingWrite('a', a);
    registerPendingWrite('b', b);
    flushPendingWrite('a');
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    expect(hasPendingWrite('b')).toBe(true);
  });

  it('keeps flushing when one write throws', () => {
    const b = jest.fn();
    registerPendingWrite('a', () => {
      throw new Error('boom');
    });
    registerPendingWrite('b', b);
    flushPendingWrites();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('an old undo does not drop a newer write under the same key', () => {
    const first = jest.fn();
    const second = jest.fn();
    const undoFirst = registerPendingWrite('a', first);
    registerPendingWrite('a', second);
    undoFirst();
    flushPendingWrites();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
