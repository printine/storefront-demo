import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicCustomer, type CustomerRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { listDemoOrdersForCustomer } from "@/lib/server/demo-orders";
import { bodyObject, cleanEmail, cleanText, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: RouteContext<"/api/admin/customers/[id]">) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const { id } = await context.params;
  const row = getDb().prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE id = ?").get(id) as CustomerRecord | undefined;
  return row ? json({ customer: publicCustomer(row), orders: listDemoOrdersForCustomer(id) }) : error("Customer not found.", 404);
}

async function handlePATCH(request: NextRequest, context: RouteContext<"/api/admin/customers/[id]">) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  const db = getDb();
  const existing = db.prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE id = ?").get(id) as CustomerRecord | undefined;
  if (!existing) return error("Customer not found.", 404);
  const firstName = body.firstName === undefined ? existing.first_name : cleanText(body.firstName);
  const lastName = body.lastName === undefined ? existing.last_name : cleanText(body.lastName);
  const email = body.email === undefined ? existing.email : cleanEmail(body.email);
  const phone = body.phone === undefined ? existing.phone : typeof body.phone === "string" && body.phone.trim().length <= 50 ? body.phone.trim() : null;
  const location = body.location === undefined ? existing.location : typeof body.location === "string" && body.location.trim().length <= 180 ? body.location.trim() : null;
  const status = body.status === undefined ? existing.status : body.status;
  if (!firstName || !lastName || !email || phone === null || location === null || !["active", "disabled"].includes(String(status))) return error("Invalid customer details.");
  if (db.prepare("SELECT 1 FROM customers WHERE email = ? AND id <> ?").get(email, id)) return error("That email is already in use.", 409);
  db.prepare("UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, location = ?, status = ?, updated_at = ? WHERE id = ?")
    .run(firstName, lastName, email, phone, location, status as string, Math.floor(Date.now() / 1000), id);
  if (status === "disabled") db.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").run(id);
  const updated = db.prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE id = ?").get(id) as CustomerRecord;
  return json({ customer: publicCustomer(updated) });
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
