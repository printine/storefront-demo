import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { getDb } from "./db";
import { connectionStatus, printineRequest } from "./printine";

const reads = new AsyncLocalStorage<Map<string, Promise<unknown>>>();
const inFlight = new WeakMap<ReturnType<typeof getDb>, Map<string, Promise<unknown>>>();
const maxInFlightReads = 128;

/** Route handlers have no React request cache. Scope their duplicate JSON reads explicitly. */
export function withProductSourceReads<T>(work: () => Promise<T>) {
  return reads.run(new Map(), work);
}

// React deduplicates server-component reads. Media routes additionally share only
// overlapping reads, never completed metadata or failures: the next request must
// still observe a withdrawal. A durable database adapter is stable for its DO's
// lifetime; the WeakMap keeps distinct stores isolated without retaining them.
async function readProductSource<T>(path: string): Promise<T> {
  const scope = reads.getStore();
  if (!scope) return printineRequest(path).then(response => response.json()) as Promise<T>;

  const db = getDb();
  const credential = db.prepare("SELECT encrypted_key FROM printine_connection WHERE id = 1").get() as { encrypted_key: string } | undefined;
  // verifiedAt/keySuffix alone cannot distinguish same-second key rotations.
  const key = JSON.stringify([connectionStatus(), credential?.encrypted_key, path]);
  const hit = scope.get(key);
  if (hit) return hit as Promise<T>;

  let pending = inFlight.get(db);
  if (!pending) { pending = new Map(); inFlight.set(db, pending); }
  const shared = pending.get(key);
  if (shared) { scope.set(key, shared); return shared as Promise<T>; }

  const result = printineRequest(path).then(response => response.json()) as Promise<T>;
  scope.set(key, result);
  // Saturation falls back to an ordinary fresh read; do not grow the map or
  // evict another request's still-running promise.
  if (pending.size < maxInFlightReads) {
    pending.set(key, result);
    const clear = () => { if (pending.get(key) === result) pending.delete(key); };
    void result.then(clear, clear);
  }
  return result;
}

export const productSourceJson = cache(readProductSource);
