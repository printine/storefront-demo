import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicAdmin, type AdminRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, cleanEmail, cleanText, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  const user = adminFromRequest(request);
  return user ? json({ user: publicAdmin(user) }) : error("Sign in required.", 401);
}

async function handlePATCH(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  const name = cleanText(body?.name);
  const email = cleanEmail(body?.email);
  if (!name || !email) return error("Provide a name and valid email.");
  const db = getDb();
  if (db.prepare("SELECT 1 FROM admin_users WHERE email = ? AND id <> ?").get(email, actor.id)) return error("That email is already in use.", 409);
  db.prepare("UPDATE admin_users SET name = ?, email = ?, updated_at = ? WHERE id = ?")
    .run(name, email, Math.floor(Date.now() / 1000), actor.id);
  const user = db.prepare("SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users WHERE id = ?").get(actor.id) as AdminRecord;
  return json({ user: publicAdmin(user) });
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
