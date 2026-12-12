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
