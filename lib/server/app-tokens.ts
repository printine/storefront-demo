import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import type { CustomerRecord } from "./auth";

export const APP_ACCESS_TTL = 15 * 60;
export const APP_SESSION_TTL = 30 * 24 * 60 * 60;
const now = () => Math.floor(Date.now() / 1000);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const validAccess = (token: string) => /^pat_[A-Za-z0-9_-]{43}$/.test(token);
const validRefresh = (token: string) => /^prt_[A-Za-z0-9_-]{43}$/.test(token);
const customerColumns = "c.id, c.first_name, c.last_name, c.email, c.phone, c.location, c.status, c.created_at, c.last_login_at";

/** A malformed Authorization header must never fall back to a browser cookie. */
export function requestAccessToken(request: { headers: Headers }): string | null {
  const match = /^Bearer[ \t]+(pat_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get("authorization") ?? "");
  return match?.[1] ?? null;
}

function issue(sessionId: string, refreshExpiresAt: number, timestamp: number) {
  const accessToken = `pat_${randomBytes(32).toString("base64url")}`;
  const refreshToken = `prt_${randomBytes(32).toString("base64url")}`;
  const expiresIn = Math.min(APP_ACCESS_TTL, refreshExpiresAt - timestamp);
  getDb().prepare(`INSERT INTO customer_app_tokens
    (access_token_hash,refresh_token_hash,session_id,created_at,access_expires_at,refresh_expires_at)
    VALUES(?,?,?,?,?,?)`).run(hash(accessToken), hash(refreshToken), sessionId, timestamp, timestamp + expiresIn, refreshExpiresAt);
  return { tokenType: "Bearer" as const, accessToken, expiresIn, refreshToken, refreshExpiresIn: refreshExpiresAt - timestamp };
}

export function createAppSession(customerId: string) {
  const db = getDb(), timestamp = now();
  return databaseTransaction(db, () => {
    db.prepare("DELETE FROM customer_app_sessions WHERE expires_at <= ?").run(timestamp);
    const id = randomUUID(), expiresAt = timestamp + APP_SESSION_TTL;
    db.prepare("INSERT INTO customer_app_sessions(id,customer_id,created_at,expires_at) VALUES(?,?,?,?)")
      .run(id, customerId, timestamp, expiresAt);
    return issue(id, expiresAt, timestamp);
  });
}

export function customerFromAccessToken(token: string | null): CustomerRecord | null {
  if (!token || !validAccess(token)) return null;
  return getDb().prepare(`SELECT ${customerColumns} FROM customer_app_tokens t
    JOIN customer_app_sessions s ON s.id = t.session_id JOIN customers c ON c.id = s.customer_id
    WHERE t.access_token_hash = ? AND t.used_at IS NULL AND t.access_expires_at > ?
    AND s.revoked_at IS NULL AND s.expires_at > ? AND c.status = 'active'`)
    .get(hash(token), now(), now()) as CustomerRecord | undefined ?? null;
}

export function refreshAppSession(token: string) {
  if (!validRefresh(token)) return null;
  const db = getDb(), timestamp = now();
  // No await inside this transaction: two refreshes cannot consume the same credential.
  return databaseTransaction(db, () => {
    const row = db.prepare(`SELECT t.session_id, t.used_at, t.refresh_expires_at,
      s.expires_at, s.revoked_at, ${customerColumns} FROM customer_app_tokens t
      JOIN customer_app_sessions s ON s.id = t.session_id JOIN customers c ON c.id = s.customer_id
      WHERE t.refresh_token_hash = ?`).get(hash(token)) as (CustomerRecord & {
        session_id: string; used_at: number | null; refresh_expires_at: number; expires_at: number; revoked_at: number | null;
      }) | undefined;
    if (!row || row.revoked_at !== null) return null;
    if (row.used_at !== null || row.refresh_expires_at <= timestamp || row.expires_at <= timestamp || row.status !== "active") {
      // Return rather than throw: replay revocation must commit, not roll back.
      db.prepare("UPDATE customer_app_sessions SET revoked_at = ? WHERE id = ?").run(timestamp, row.session_id);
      return null;
    }
    db.prepare("UPDATE customer_app_tokens SET used_at = ? WHERE refresh_token_hash = ?").run(timestamp, hash(token));
    return { tokens: issue(row.session_id, Math.min(row.refresh_expires_at, row.expires_at), timestamp), customer: row };
  });
}

/** Refresh-based logout still works when the access token has expired. Idempotent. */
export function revokeAppRefreshToken(token: string) {
  if (!validRefresh(token)) return;
  getDb().prepare(`UPDATE customer_app_sessions SET revoked_at = ? WHERE revoked_at IS NULL
    AND id IN (SELECT session_id FROM customer_app_tokens WHERE refresh_token_hash = ?)`)
    .run(now(), hash(token));
}

export function revokeAppAccessToken(token: string | null) {
  if (!token || !validAccess(token)) return;
  getDb().prepare(`UPDATE customer_app_sessions SET revoked_at = ? WHERE revoked_at IS NULL
    AND id IN (SELECT session_id FROM customer_app_tokens WHERE access_token_hash = ?)`)
    .run(now(), hash(token));
}

export function revokeAllAppSessions(customerId: string) {
  getDb().prepare("UPDATE customer_app_sessions SET revoked_at = ? WHERE customer_id = ? AND revoked_at IS NULL")
    .run(now(), customerId);
}
