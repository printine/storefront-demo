import { databaseTransaction } from "../../../../../lib/server/database-transaction";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { clearSessionCookie, customerFromRequest } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/server/password";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  const current = body?.currentPassword;
  const next = body?.newPassword;
  if (!validatePassword(next)) return error("New password must be 12–128 characters.");

  const db = getDb();
  const row = db.prepare("SELECT password_hash FROM customers WHERE id = ?").get(customer.id) as { password_hash: string | null } | undefined;
  if (!row) return error("Sign in required.", 401);
  // Accounts created through Google have no password yet; the current session already proves ownership.
  if (row.password_hash) {
    if (typeof current !== "string" || !verifyPassword(current, row.password_hash)) return error("Current password is incorrect.", 403);
    if (current === next) return error("Choose a different new password.");
  }

  databaseTransaction(db, () => {
    db.prepare("UPDATE customers SET password_hash = ?, updated_at = ? WHERE id = ?")
      .run(hashPassword(next), Math.floor(Date.now() / 1000), customer.id);
    db.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").run(customer.id);
  });
  const response = NextResponse.json({ ok: true, reauthenticate: true }, { headers: { "Cache-Control": "no-store" } });
  clearSessionCookie(response, "customer");
  return response;
}
