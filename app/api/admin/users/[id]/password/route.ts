import { adminRoute } from "@/lib/server/admin-route";
import { databaseTransaction } from "../../../../../../lib/server/database-transaction";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword } from "@/lib/server/password";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest, context: RouteContext<"/api/admin/users/[id]/password">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner") return error("Owner access required.", 403);
  const { id } = await context.params;
  if (id === actor.id) return error("Change your own password from Profile.");
  const body = await bodyObject(request);
  if (!validatePassword(body?.password)) return error("Password must be 12–128 characters.");
  const password = body.password;
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM admin_users WHERE id = ?").get(id)) return error("User not found.", 404);
  databaseTransaction(db, () => {
    db.prepare("UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?")
      .run(hashPassword(password), Math.floor(Date.now() / 1000), id);
    db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(id);
  });
  return json({ ok: true });
}

export const POST = adminRoute(handlePOST);
