import type { DatabaseSync } from "node:sqlite";

/** Millisecond deadlines; active leases delay recovery, while daily storage GC keeps its normal ceiling. */
export function nextFulfillmentAlarm(db: DatabaseSync, now = Date.now()) {
  const row = db.prepare(`SELECT MIN(CASE WHEN state='running' THEN lease_until ELSE next_attempt_at END) AS next_at
    FROM checkout_fulfillment_jobs WHERE state IN ('pending','running')`).get() as { next_at: number | null };
  return Math.max(now + 1000, Math.min(now + 86400000, row.next_at ?? now + 86400000));
}
