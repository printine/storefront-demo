import { appAuthBody } from "@/lib/server/app-auth-http";
import { enforceTurnstile, turnstileFailure } from "@/lib/server/turnstile";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { createAdminSession, loginAdmin, publicAdmin, setSessionCookie } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { cleanEmail, error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await appAuthBody(request);
  const email = cleanEmail(body?.email);
  const password = body?.password;
  if (!email || typeof password !== "string") return error("Enter a valid email and password.");
  const ownerCount = getDb().prepare("SELECT COUNT(*) AS count FROM admin_users WHERE role = 'owner' AND status = 'active'").get() as { count: number };
  if (!ownerCount.count) return error("Admin is not initialized. Run pnpm admin:init on the server.", 503);
  try { await enforceTurnstile(request, body!, "admin_login"); } catch (cause) { return turnstileFailure(cause); }
  const user = loginAdmin(email, password);
  if (!user) return error("Incorrect credentials or account temporarily unavailable.", 401);
  const session = createAdminSession(user.id, body?.remember === true);
  const response = NextResponse.json({ user: publicAdmin(user) }, { headers: { "Cache-Control": "no-store" } });
  setSessionCookie(response, "admin", session.token, session.maxAge);
  return response;
}
