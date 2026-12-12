/**
 * Writes the UI already shows as done but holds back for an undo window (for example a
 * one-click bank match). Each entry is a flush function that sends the write at once.
 *
 * They must never be lost silently, so they are flushed:
 *   - by their owner when it unmounts or its context (the coop) changes;
 *   - on `pagehide` (reload, tab close, hard navigation); the flush then has to use
 *     `fetch(..., { keepalive: true })` so the request outlives the page;
 *   - by logout and account switching, before the access token changes. A flush must send
 *     with the access token of the session that made the write (`api(..., { pinnedAccessToken })`),
 *     so neither the request nor its response handling can touch another session.
 */
type Flush = () => void | Promise<unknown>;

const writes = new Map<string, Flush>();
// Writes already sent (by their timer, their owner or a flush) until their request settles.
// Logout waits on these too: a sent write is not authenticated until its response is back.
const inFlight = new Set<Promise<unknown>>();
let listening = false;

function send(flush: Flush): Promise<unknown> {
  let sent: Promise<unknown>;
  try {
    sent = Promise.resolve(flush());
  } catch (error) {
    sent = Promise.reject(error);
  }
  const tracked = sent.then(
    () => undefined,
    () => undefined,
  );
  inFlight.add(tracked);
  void tracked.then(() => inFlight.delete(tracked));
  return sent;
}

/**
 * Sends every pending write now (each flush runs once) and resolves when those, and every
 * write sent earlier that is still in flight, have settled. Logout and account switching
 * wait on this before the session goes away. It never rejects.
 */
export function flushPendingWrites(): Promise<void> {
  const all = [...writes.values()];
  writes.clear();
  for (const flush of all) void send(flush).catch(() => undefined);
  return Promise.all([...inFlight]).then(() => undefined);
}

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('pagehide', () => {
    void flushPendingWrites();
  });
}

/** Registers a pending write under a unique key. Returns a function that drops it unsent. */
export function registerPendingWrite(key: string, flush: Flush): () => void {
  listen();
  writes.set(key, flush);
  return () => {
    if (writes.get(key) === flush) writes.delete(key);
  };
}

/** Sends one pending write now, if it is still pending. */
export function flushPendingWrite(key: string): void {
  const flush = writes.get(key);
  if (!flush) return;
  writes.delete(key);
  void send(flush).catch(() => undefined);
}

export function hasPendingWrite(key: string): boolean {
  return writes.has(key);
}
