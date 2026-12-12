/**
 * Writes the UI already shows as done but holds back for an undo window (for example a
 * one-click bank match). Each entry is a flush function that sends the write at once.
 *
 * They must never be lost silently, so they are flushed:
 *   - by their owner when it unmounts or its context (the coop) changes;
 *   - on `pagehide` (reload, tab close, hard navigation); the flush then has to use
 *     `fetch(..., { keepalive: true })` so the request outlives the page;
 *   - by logout and account switching, before the access token changes, so the write still
 *     goes out under the account that made it.
 */
type Flush = () => void;

const writes = new Map<string, Flush>();
let listening = false;

/** Sends every pending write now. Each flush runs once. */
export function flushPendingWrites(): void {
  const all = [...writes.values()];
  writes.clear();
  for (const flush of all) {
    try {
      flush();
    } catch {
      /* one failing flush must not stop the others */
    }
  }
}

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('pagehide', flushPendingWrites);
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
  flush();
}

export function hasPendingWrite(key: string): boolean {
  return writes.has(key);
}
