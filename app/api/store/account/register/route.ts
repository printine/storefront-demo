import { appAuthBody } from "@/lib/server/app-auth-http";
import { enforceTurnstile, turnstileFailure } from "@/lib/server/turnstile";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { createCustomerSession, publicCustomer, setSessionCookie, type CustomerRecord } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { cleanEmail, cleanText, error, validMutation } from "@/lib/server/http";
import { hashPassword, validatePassword } from "@/lib/server/password";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await appAuthBody(request);
  const firstName = cleanText(body?.firstName);
  const lastName = cleanText(body?.lastName);
  const email = cleanEmail(body?.email);
  const password = body?.password;
  if (!firstName || !lastName || !email || !validatePassword(password)) return error("Provide a name, valid email, and password of 12–128 characters.");
  try { await enforceTurnstile(request, body!, "customer_registration"); } catch (cause) { return turnstileFailure(cause); }
  const db = getDb();
  if (db.prepare("SELECT 1 FROM customers WHERE email = ?").get(email)) return error("That email is already registered.", 409);
  const id = randomUUID();
  const timestamp = Math.floor(Date.now() / 1000);
  db.prepare("INSERT INTO customers (id, first_name, last_name, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, firstName, lastName, email, hashPassword(password), timestamp, timestamp);
  const customer = db.prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at FROM customers WHERE id = ?").get(id) as CustomerRecord;
  const session = createCustomerSession(id);
  const response = NextResponse.json({ customer: { ...publicCustomer(customer), hasPassword: true, googleLinked: false } }, { status: 201, headers: { "Cache-Control": "no-store" } });
  setSessionCookie(response, "customer", session.token, session.maxAge);
  return response;
}
