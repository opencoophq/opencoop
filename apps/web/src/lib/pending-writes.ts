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
let listening = false;

/**
 * Sends every pending write now. Each flush runs once. The promise settles when every write
 * has settled (logout waits on it before it revokes the session); it never rejects.
 */
export function flushPendingWrites(): Promise<void> {
  const all = [...writes.values()];
  writes.clear();
  const sent = all.map((flush) => {
    try {
      return Promise.resolve(flush());
    } catch (error) {
      return Promise.reject(error);
    }
  });
  return Promise.allSettled(sent).then(() => undefined);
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
  void flush();
}

export function hasPendingWrite(key: string): boolean {
  return writes.has(key);
}
