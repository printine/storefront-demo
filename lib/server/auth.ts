import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getDb } from "./db";
import { verifyPassword } from "./password";
import { adminDemoReadContext, DEMO_TOKEN_PREFIX, readAdminDemoSession } from "./admin-demo-session";
import { customerFromAccessToken, requestAccessToken, revokeAppAccessToken, revokeAllAppSessions } from "./app-tokens";
import { databaseTransaction } from "./database-transaction";

export const ADMIN_COOKIE = "printine_admin_session";
export const CUSTOMER_COOKIE = "printine_customer_session";
const DAY = 24 * 60 * 60;

export type AdminRecord = {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "staff" | "viewer";
  status: "active" | "disabled";
  created_at: number;
  last_login_at: number | null;
};

export type CustomerRecord = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  location: string;
  status: "active" | "disabled";
  created_at: number;
  last_login_at: number | null;
};

export function publicAdmin(user: AdminRecord) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, status: user.status, createdAt: user.created_at, lastLoginAt: user.last_login_at, ...(user.role === "viewer" ? { readOnly: true } : {}) };
}

export function publicCustomer(customer: CustomerRecord) {
  return { id: customer.id, firstName: customer.first_name, lastName: customer.last_name, email: customer.email, phone: customer.phone, location: customer.location, status: customer.status, createdAt: customer.created_at, lastLoginAt: customer.last_login_at };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function now() {
  return Math.floor(Date.now() / 1000);
}

export function adminFromSessionToken(token: string | undefined): AdminRecord | null {
  if (!token) return null;
  if (token.startsWith(DEMO_TOKEN_PREFIX)) return readAdminDemoSession(token);
  return getDb().prepare(`SELECT u.id, u.name, u.email, u.role, u.status, u.created_at, u.last_login_at
    FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`)
    .get(hashToken(token), now()) as AdminRecord | undefined ?? null;
}

export function adminFromRequest(request: NextRequest): AdminRecord | null {
  const actor = adminFromSessionToken(request.cookies.get(ADMIN_COOKIE)?.value);
  if (actor?.role === "viewer" && adminDemoReadContext.getStore() !== request.method) return null;
  return actor;
}

export function customerFromRequest(request: NextRequest): CustomerRecord | null {
  if (request.headers.has("authorization")) return customerFromAccessToken(requestAccessToken(request));
  const token = request.cookies.get(CUSTOMER_COOKIE)?.value;
  if (!token) return null;
  return getDb().prepare(`SELECT c.id, c.first_name, c.last_name, c.email, c.phone, c.location, c.status, c.created_at, c.last_login_at
    FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND c.status = 'active'`)
    .get(hashToken(token), now()) as CustomerRecord | undefined ?? null;
}

export function createAdminSession(userId: string, remember: boolean) {
  const token = randomBytes(32).toString("base64url");
  const maxAge = remember ? 30 * DAY : DAY;
  const timestamp = now();
  getDb().prepare("INSERT INTO admin_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(token), userId, timestamp, timestamp + maxAge);
  return { token, maxAge: remember ? maxAge : undefined };
}

export function createCustomerSession(customerId: string) {
  const token = randomBytes(32).toString("base64url");
  const maxAge = 30 * DAY;
  const timestamp = now();
  getDb().prepare("INSERT INTO customer_sessions (token_hash, customer_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(token), customerId, timestamp, timestamp + maxAge);
  return { token, maxAge };
}

export function revokeAdminSession(request: NextRequest) {
  const token = request.cookies.get(ADMIN_COOKIE)?.value;
  if (token?.startsWith(DEMO_TOKEN_PREFIX)) return;
  if (token) getDb().prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(hashToken(token));
}

export function revokeCustomerSession(request: NextRequest) {
  if (request.headers.has("authorization")) {
    revokeAppAccessToken(requestAccessToken(request));
    return;
  }
  const token = request.cookies.get(CUSTOMER_COOKIE)?.value;
  if (token) getDb().prepare("DELETE FROM customer_sessions WHERE token_hash = ?").run(hashToken(token));
}

/** Password changes and disabling an account revoke browser and native sessions. */
export function revokeAllCustomerSessions(customerId: string) {
  const db = getDb();
  databaseTransaction(db, () => {
    db.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").run(customerId);
    revokeAllAppSessions(customerId);
  });
}

export function setSessionCookie(response: NextResponse, kind: "admin" | "customer", token: string, maxAge?: number) {
  response.cookies.set(kind === "admin" ? ADMIN_COOKIE : CUSTOMER_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    ...(maxAge ? { maxAge } : {}),
  });
}

export function clearSessionCookie(response: NextResponse, kind: "admin" | "customer") {
  response.cookies.set(kind === "admin" ? ADMIN_COOKIE : CUSTOMER_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}

export function loginAdmin(email: string, password: string): AdminRecord | null {
  const db = getDb();
  const timestamp = now();
  const attempts = db.prepare("SELECT failures, locked_until FROM admin_login_attempts WHERE email = ?").get(email) as { failures: number; locked_until: number } | undefined;
  if (attempts && attempts.locked_until > timestamp) return null;

  const row = db.prepare("SELECT id, name, email, role, status, created_at, last_login_at, password_hash FROM admin_users WHERE email = ?")
    .get(email) as (AdminRecord & { password_hash: string }) | undefined;
  if (!row || row.status !== "active" || !verifyPassword(password, row.password_hash)) {
    const failures = (attempts?.failures ?? 0) + 1;
    db.prepare(`INSERT INTO admin_login_attempts (email, failures, locked_until) VALUES (?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until`)
      .run(email, failures >= 5 ? 0 : failures, failures >= 5 ? timestamp + 15 * 60 : 0);
    return null;
  }
  db.prepare("DELETE FROM admin_login_attempts WHERE email = ?").run(email);
  db.prepare("UPDATE admin_users SET last_login_at = ? WHERE id = ?").run(timestamp, row.id);
  return { ...row, last_login_at: timestamp };
}

export function loginCustomer(email: string, password: string): CustomerRecord | null {
  const db = getDb();
  const timestamp = now();
  const attempts = db.prepare("SELECT failures, locked_until FROM customer_login_attempts WHERE email = ?").get(email) as { failures: number; locked_until: number } | undefined;
  if (attempts && attempts.locked_until > timestamp) return null;
  const row = db.prepare("SELECT id, first_name, last_name, email, phone, location, status, created_at, last_login_at, password_hash FROM customers WHERE email = ?")
    .get(email) as (CustomerRecord & { password_hash: string | null }) | undefined;
  if (!row || row.status !== "active" || !row.password_hash || !verifyPassword(password, row.password_hash)) {
    const failures = (attempts?.failures ?? 0) + 1;
    db.prepare(`INSERT INTO customer_login_attempts (email, failures, locked_until) VALUES (?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until`)
      .run(email, failures >= 5 ? 0 : failures, failures >= 5 ? timestamp + 15 * 60 : 0);
    return null;
  }
  db.prepare("DELETE FROM customer_login_attempts WHERE email = ?").run(email);
  db.prepare("UPDATE customers SET last_login_at = ? WHERE id = ?").run(timestamp, row.id);
  return { ...row, last_login_at: timestamp };
}
