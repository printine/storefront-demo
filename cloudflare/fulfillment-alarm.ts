import type { DatabaseSync } from "node:sqlite";

/** Millisecond deadlines; active leases delay recovery, while daily storage GC keeps its normal ceiling. */
export function nextFulfillmentAlarm(db: DatabaseSync, now = Date.now()) {
  const row = db.prepare(`SELECT MIN(CASE WHEN state='running' THEN lease_until ELSE next_attempt_at END) AS next_at
    FROM checkout_fulfillment_jobs WHERE state IN ('pending','running')`).get() as { next_at: number | null };
  const deadlines=[row.next_at ?? now+86400000];
  for (const [table, pending] of [["email_deliveries", "'pending','retry','running'"], ["financial_sync_jobs", "'pending','running'"]] as const) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue;
    const job=db.prepare(`SELECT MIN(CASE WHEN state='running' THEN lease_until ELSE next_attempt_at END) next_at FROM ${table} WHERE state IN (${pending})`).get() as {next_at:number|null};
    if(job.next_at!==null)deadlines.push(job.next_at);
  }
  const email=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='store_email_settings'").get();
  if(email && db.prepare('SELECT 1 FROM store_email_settings WHERE id=1 AND enabled=1').get())deadlines.push(now+300000);
  return Math.max(now + 1000, Math.min(now + 86400000, ...deadlines));
}
