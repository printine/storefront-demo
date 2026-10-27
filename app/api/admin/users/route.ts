import { adminRoute } from "@/lib/server/admin-route";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicAdmin, type AdminRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { bodyObject, cleanEmail, cleanText, error, json, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword } from "@/lib/server/password";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner") return error("Owner access required.", 403);
  const rows = getDb().prepare("SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users ORDER BY created_at ASC").all() as AdminRecord[];
  return json({ users: rows.map(publicAdmin) });
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner") return error("Owner access required.", 403);
  const body = await bodyObject(request);
  const name = cleanText(body?.name);
  const email = cleanEmail(body?.email);
  const password = body?.password;
  const role = body?.role;
  if (!name || !email || !validatePassword(password) || !["owner", "admin", "staff"].includes(String(role))) {
    return error("Provide a name, valid email, role, and password of 12–128 characters.");
  }
  const db = getDb();
  if (db.prepare("SELECT 1 FROM admin_users WHERE email = ?").get(email)) return error("That email is already in use.", 409);
  const timestamp = Math.floor(Date.now() / 1000);
  const id = randomUUID();
  db.prepare("INSERT INTO admin_users (id, name, email, password_hash, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)")
    .run(id, name, email, hashPassword(password), role as string, timestamp, timestamp);
  const user = db.prepare("SELECT id, name, email, role, status, created_at, last_login_at FROM admin_users WHERE id = ?").get(id) as AdminRecord;
  return json({ user: publicAdmin(user) }, 201);
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
