import { adminRoute } from "@/lib/server/admin-route";
import { databaseTransaction } from "../../../../../lib/server/database-transaction";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicAdmin, type AdminRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, cleanText, error, json, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword } from "@/lib/server/password";

export const runtime = "nodejs";

async function handlePATCH(request: NextRequest, context: RouteContext<"/api/admin/users/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner") return error("Owner access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  const db = getDb();
  const existing = db.prepare("SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users WHERE id = ?").get(id) as AdminRecord | undefined;
  if (!existing) return error("User not found.", 404);
  const name = body.name === undefined ? existing.name : cleanText(body.name);
  const role = body.role === undefined ? existing.role : body.role;
  const status = body.status === undefined ? existing.status : body.status;
  const newPassword = body.password === undefined ? null : body.password;
  if (!name || !["owner", "admin", "staff"].includes(String(role)) || !["active", "disabled"].includes(String(status))) return error("Invalid user details.");
  if (newPassword !== null && !validatePassword(newPassword)) return error("Password must be 12–128 characters.");
  if (id === actor.id && (role !== actor.role || status !== "active")) return error("You cannot change your own role or disable your account.");
  if (id === actor.id && newPassword !== null) return error("Change your own password from Profile.");
  if (existing.role === "owner" && existing.status === "active" && (role !== "owner" || status !== "active")) {
    const owners = db.prepare("SELECT COUNT(*) AS count FROM admin_users WHERE role = 'owner' AND status = 'active'").get() as { count: number };
    if (owners.count <= 1) return error("At least one active owner is required.");
  }
  const timestamp = Math.floor(Date.now() / 1000);
  databaseTransaction(db, () => {
    db.prepare("UPDATE admin_users SET name = ?, role = ?, status = ?, updated_at = ? WHERE id = ?")
      .run(name, role as string, status as string, timestamp, id);
    if (newPassword !== null) db.prepare("UPDATE admin_users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), id);
    if (status === "disabled" || newPassword !== null) db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(id);
  });
  const updated = db.prepare("SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users WHERE id = ?").get(id) as AdminRecord;
  return json({ user: publicAdmin(updated) });
}

export const PATCH = adminRoute(handlePATCH);
