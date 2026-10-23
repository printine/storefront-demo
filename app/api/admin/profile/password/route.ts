import { adminRoute } from "@/lib/server/admin-route";
import { databaseTransaction } from "../../../../../lib/server/database-transaction";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { adminFromRequest, clearSessionCookie } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword, verifyPassword } from "@/lib/server/password";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  const current = body?.currentPassword;
  const next = body?.newPassword;
  if (typeof current !== "string" || !validatePassword(next)) return error("New password must be 12–128 characters.");
  const db = getDb();
  const row = db.prepare("SELECT password_hash FROM admin_users WHERE id = ?").get(actor.id) as { password_hash: string };
  if (!verifyPassword(current, row.password_hash)) return error("Current password is incorrect.", 403);
  if (current === next) return error("Choose a different new password.");
  databaseTransaction(db, () => {
    db.prepare("UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?")
      .run(hashPassword(next), Math.floor(Date.now() / 1000), actor.id);
    db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(actor.id);
  });
  const response = NextResponse.json({ ok: true, reauthenticate: true }, { headers: { "Cache-Control": "no-store" } });
  clearSessionCookie(response, "admin");
  return response;
}

export const POST = adminRoute(handlePOST);
