import type { NextRequest } from "next/server";
import { customerFromRequest, publicCustomer, type CustomerRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { customerSignInMethods } from "@/lib/server/google-auth";
import { bodyObject, cleanEmail, cleanText, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const customer = customerFromRequest(request);
  return customer ? json({ customer: { ...publicCustomer(customer), ...customerSignInMethods(customer.id) } }) : error("Sign in required.", 401);
}

export async function PATCH(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = customerFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  const firstName = cleanText(body?.firstName);
  const lastName = cleanText(body?.lastName);
  const email = cleanEmail(body?.email);
  const phone = typeof body?.phone === "string" && body.phone.trim().length <= 50 ? body.phone.trim() : null;
  if (!firstName || !lastName || !email || phone === null) return error("Invalid profile details.");
  const db = getDb();
  if (db.prepare("SELECT 1 FROM customers WHERE email = ? AND id <> ?").get(email, actor.id)) return error("That email is already in use.", 409);
  db.prepare("UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?")
    .run(firstName, lastName, email, phone, Math.floor(Date.now() / 1000), actor.id);
  const customer = db.prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE id = ?").get(actor.id) as CustomerRecord;
  return json({ customer: { ...publicCustomer(customer), ...customerSignInMethods(customer.id) } });
}
