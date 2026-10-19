import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { printineRequest } from "./printine";

const reads = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

/** Route handlers have no React request cache. Scope their duplicate JSON reads explicitly. */
export function withProductSourceReads<T>(work: () => Promise<T>) {
  return reads.run(new Map(), work);
}

// React deduplicates server-component reads; the explicit scope covers media routes.
// Nothing is retained across requests, so withdrawals and App changes stay live.
async function readProductSource<T>(path: string): Promise<T> {
  const scope = reads.getStore();
  const hit = scope?.get(path);
  if (hit) return hit as Promise<T>;
  const result = printineRequest(path).then(response => response.json()) as Promise<T>;
  scope?.set(path, result);
  return result;
}

export const productSourceJson = cache(readProductSource);
