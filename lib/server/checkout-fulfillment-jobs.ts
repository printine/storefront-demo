import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { submitFulfillment } from "./printine-fulfillment";
import { PrintineApiError } from "./printine";

const LEASE_MS = 120000;
const MAX_ATTEMPTS = 8;

/** Called inside the order transaction so a saved checkout cannot lose its dispatch job. */
export function enqueueCheckoutFulfillment(requestId: string, db: DatabaseSync = getDb()) {
  const now = Date.now();
  db.prepare("INSERT OR IGNORE INTO checkout_fulfillment_jobs(request_id,next_attempt_at,updated_at) VALUES(?,?,?)").run(requestId, now, now);
}

/** A validated checkout replay may resume its own failed work, never unrelated historical orders. */
export function resumeCheckoutFulfillment(orderId: string) {
  const db = getDb(), now = Date.now();
  return db.prepare(`UPDATE checkout_fulfillment_jobs SET state='pending',attempts=0,next_attempt_at=?,lease_until=NULL,lease_token=NULL,updated_at=?
    WHERE state IN ('failed','pending') AND request_id IN (SELECT id FROM printine_order_requests WHERE order_id=?)`).run(now, now, orderId);
}

/** Claim before I/O. Lease tokens prevent an interrupted worker from completing a later worker's claim. */
export async function runCheckoutFulfillmentJobs(orderId?: string) {
  const db = getDb();
  for (let count = 0; count < 2; count++) {
    const now = Date.now();
    const job = db.prepare(`SELECT j.request_id,j.attempts,r.order_id,r.fulfillment_order_id
      FROM checkout_fulfillment_jobs j JOIN printine_order_requests r ON r.id=j.request_id
      WHERE ((j.state='pending' AND j.next_attempt_at<=?) OR (j.state='running' AND j.lease_until<=?))
        AND (? IS NULL OR r.order_id=?)
        AND (SELECT COUNT(*) FROM checkout_fulfillment_jobs WHERE state='running' AND lease_until>?)<2
        ORDER BY j.next_attempt_at LIMIT 1`)
      .get(now, now, orderId ?? null, orderId ?? null, now) as { request_id: string; attempts: number; order_id: string; fulfillment_order_id: string } | undefined;
    if (!job) return;
    const token = randomUUID();
    const claim = db.prepare(`UPDATE checkout_fulfillment_jobs SET state='running',attempts=attempts+1,lease_until=?,lease_token=?,updated_at=?
      WHERE request_id=? AND ((state='pending' AND next_attempt_at<=?) OR (state='running' AND lease_until<=?))
        AND (SELECT COUNT(*) FROM checkout_fulfillment_jobs WHERE state='running' AND lease_until>?)<2`)
      .run(now + LEASE_MS, token, now, job.request_id, now, now, now);
    if (!claim.changes) continue;
    // A large archive can span many bounded upstream requests. Keep this claim
    // alive while the worker is healthy; interruption still recovers by lease.
    const heartbeat = setInterval(() => {
      try {
        db.prepare("UPDATE checkout_fulfillment_jobs SET lease_until=?,updated_at=? WHERE request_id=? AND state='running' AND lease_token=?")
          .run(Date.now() + LEASE_MS, Date.now(), job.request_id, token);
      } catch { /* An interrupted database will recover through its persisted lease. */ }
    }, LEASE_MS / 4);
    try {
      await submitFulfillment(job.order_id, job.fulfillment_order_id);
      db.prepare(`UPDATE checkout_fulfillment_jobs SET state='done',lease_until=NULL,lease_token=NULL,updated_at=?
        WHERE request_id=? AND lease_token=?`).run(Date.now(), job.request_id, token);
    } catch (cause) {
      // Permissions, version conflicts and invalid inputs require merchant attention; do not loop forever.
      const retry = job.attempts + 1 < MAX_ATTEMPTS && !(cause instanceof PrintineApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 429);
      const delay = Math.min(300000, 5000 * 3 ** job.attempts);
      db.prepare(`UPDATE checkout_fulfillment_jobs SET state=?,next_attempt_at=?,lease_until=NULL,lease_token=NULL,updated_at=?
        WHERE request_id=? AND lease_token=?`).run(retry ? "pending" : "failed", Date.now() + delay, Date.now(), job.request_id, token);
      // submitFulfillment already persists its error and original payload/key for the admin retry action.
    } finally {
      clearInterval(heartbeat);
    }
  }
}
