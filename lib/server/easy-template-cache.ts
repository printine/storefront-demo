import { createHash } from "node:crypto";
import { getDb } from "./db";
import type { StoreProduct } from "./products";
import { connectionStatus } from "./printine";

const caches = new WeakMap<ReturnType<typeof getDb>, Map<string, { expires: number; json: string }>>();
const TTL = 120000, BUDGET = 8 * 1024 * 1024;

/** Private per-database cache for saving a cart design already shown by the editor.
 * Public context reads and checkout never consume it. Credential changes invalidate it.
 */
export function cartTemplateCache(product: StoreProduct) {
  const db = getDb(), connection = connectionStatus();
  const row = db.prepare("SELECT encrypted_key FROM printine_connection WHERE id=1").get() as { encrypted_key: string } | undefined;
  const credential = createHash("sha256").update(row?.encrypted_key ?? "").digest("hex");
  const key = JSON.stringify([connection.apiBaseUrl, credential, connection.scopes, product.id, product.sourceAppId,
    product.sourceEnvironment, product.sourceId, product.sourceVersion, product.sourceModelId]);
  let cache = caches.get(db);
  if (!cache) { cache = new Map(); caches.set(db, cache); }
  for (const [id, entry] of cache) if (entry.expires <= Date.now()) cache.delete(id);
  return {
    read(): Record<string, unknown> | null {
      const hit = cache.get(key);
      return hit ? JSON.parse(hit.json) : null;
    },
    write(json: string) {
      if (Buffer.byteLength(json) > BUDGET) return;
      cache.delete(key);
      let used = Buffer.byteLength(json);
      for (const entry of cache.values()) used += Buffer.byteLength(entry.json);
      while (used > BUDGET && cache.size) {
        const oldest = cache.keys().next().value!;
        used -= Buffer.byteLength(cache.get(oldest)!.json); cache.delete(oldest);
      }
      cache.set(key, { expires: Date.now() + TTL, json });
    },
  };
}
