import { createHash, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { CUSTOMER_COOKIE } from "./auth";
import { requestAccessToken } from "./app-tokens";
import { databaseTransaction } from "./database-transaction";
import { getDb } from "./db";
import { verifyPassword } from "./password";
import { ensureFrozenOrderArtworks } from "./order-artworks";

type Account = { id: string; email: string; password_hash: string | null };
type Result = { ok: true } | { error: string; status: number; code?: string };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function accountDeletionRequirements(customerId: string) {
  const row = getDb().prepare("SELECT password_hash FROM customers WHERE id=? AND status='active'")
    .get(customerId) as { password_hash: string | null } | undefined;
  return row ? { requiresPassword: Boolean(row.password_hash) } : null;
}

function recentlySignedIn(request: NextRequest, customerId: string, timestamp: number) {
  const db = getDb();
  if (request.headers.has("authorization")) {
    const token = requestAccessToken(request);
    return token && db.prepare(`SELECT 1 FROM customer_app_sessions s JOIN customer_app_tokens t ON t.session_id=s.id
      WHERE s.customer_id=? AND t.access_token_hash=? AND s.created_at>=? AND s.created_at<=?
      AND s.revoked_at IS NULL AND s.expires_at>? AND t.used_at IS NULL AND t.access_expires_at>?`)
      .get(customerId, digest(token), timestamp - 600, timestamp, timestamp, timestamp);
  }
  const token = request.cookies.get(CUSTOMER_COOKIE)?.value;
  return token && db.prepare(`SELECT 1 FROM customer_sessions WHERE customer_id=? AND token_hash=?
    AND created_at>=? AND created_at<=? AND expires_at>?`)
    .get(customerId, digest(token), timestamp - 600, timestamp, timestamp);
}

/** Older orders must retain their own originals before the editable library is erased. */
function preserveLegacyArtworks(customerId: string) {
  const db = getDb();
  const rows = db.prepare("SELECT id,items_json FROM demo_orders WHERE customer_id=?").all(customerId) as { id: string; items_json: string }[];
  for (const row of rows) {
    const items = JSON.parse(row.items_json) as { designSnapshot?: { draftId?: string } }[];
    for (const [index, item] of items.entries()) {
      if (!item.designSnapshot?.draftId) continue;
      const archived = db.prepare(`SELECT 1 FROM demo_order_item_designs WHERE order_id=? AND item_index=?
        UNION ALL SELECT 1 FROM demo_order_item_artwork_manifests WHERE order_id=? AND item_index=? LIMIT 1`)
        .get(row.id, index, row.id, index);
      if (!archived) ensureFrozenOrderArtworks(row.id, index);
    }
  }
}

/** Only the authenticated account is accepted. No caller-supplied customer ID. */
export function deleteCustomerAccount(request: NextRequest, customerId: string, body: Record<string, unknown>): Result {
  if (body.confirmation !== "DELETE" || typeof body.email !== "string" || body.email.length > 254 ||
      Object.keys(body).some(key => !["confirmation", "email", "currentPassword"].includes(key))) {
    return { error: "Confirm account deletion.", status: 400 };
  }
  const db = getDb(), timestamp = Math.floor(Date.now() / 1000);
  return databaseTransaction(db, (): Result => {
    const account = db.prepare("SELECT id,email,password_hash FROM customers WHERE id=? AND status='active'").get(customerId) as Account | undefined;
    if (!account) return { error: "Sign in required.", status: 401 };
    if (account.email.toLowerCase() !== (body.email as string).trim().toLowerCase()) return { error: "Account details changed. Reload this page.", status: 409 };
    const attemptKey = `account-delete:${customerId}`;
    const attempts = db.prepare("SELECT failures,locked_until FROM customer_login_attempts WHERE email=?")
      .get(attemptKey) as { failures: number; locked_until: number } | undefined;
    if (attempts && attempts.locked_until > timestamp) return { error: "Too many attempts. Try again later.", status: 429 };
    if (account.password_hash) {
      if (typeof body.currentPassword !== "string" || !body.currentPassword.length || body.currentPassword.length > 128) {
        return { error: "Enter your current password.", status: 400 };
      }
      if (!verifyPassword(body.currentPassword, account.password_hash)) {
        const failures = (attempts?.failures ?? 0) + 1;
        db.prepare(`INSERT INTO customer_login_attempts(email,failures,locked_until) VALUES(?,?,?)
          ON CONFLICT(email) DO UPDATE SET failures=excluded.failures,locked_until=excluded.locked_until`)
          .run(attemptKey, failures >= 5 ? 0 : failures, failures >= 5 ? timestamp + 900 : 0);
        // Return so the failed attempt commits, while no account data is deleted.
        return { error: "Current password is incorrect.", status: failures >= 5 ? 429 : 403 };
      }
    } else if (!recentlySignedIn(request, customerId, timestamp)) {
      return { error: "Sign in again before deleting your account.", status: 409, code: "ACCOUNT_DELETE_REAUTH_REQUIRED" };
    }

    preserveLegacyArtworks(customerId);
    for (const table of ["customization_preview_view_versions", "customization_preview_views", "customization_previews",
      "easy_customization_snapshots", "customization_drafts", "customization_images"] as const) {
      db.prepare(`DELETE FROM ${table} WHERE owner_kind='customer' AND owner_id=?`).run(customerId);
    }
    // Order-owned snapshots survive for fulfillment/support. Invalidate their old
    // guest credentials so a deleted account cannot silently become a guest owner.
    db.prepare("UPDATE demo_orders SET access_token_hash=? WHERE customer_id=?")
      .run(digest(randomBytes(32).toString("base64url")), customerId);
    db.prepare(`DELETE FROM email_deliveries WHERE order_id IS NULL AND is_test=0
      AND template IN ('password_reset','password_changed') AND (recipient=? OR
      (json_valid(message_json) AND json_extract(message_json,'$.sourceKey') IN
      (SELECT id FROM customer_password_resets WHERE customer_id=?)))`).run(account.email, customerId);
    db.prepare("DELETE FROM customer_login_attempts WHERE email IN (?,?)").run(account.email, attemptKey);
    // Cascades erase addresses, cart/mutation keys, external identities, reset
    // tokens, all browser sessions and every device's app-token family.
    // Orders keep their snapshots and have customer_id set to NULL by the FK.
    const result = db.prepare("DELETE FROM customers WHERE id=?").run(customerId);
    if (Number(result.changes) !== 1) throw new Error("Account deletion did not complete.");
    // Durable Objects store BLOBs in shared chunks. Erase unreferenced originals
    // too, while keeping chunks still referenced by orders or another customer.
    (db as typeof db & { collectGarbage?: () => void }).collectGarbage?.();
    return { ok: true };
  });
}
