import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { publicAdmin, setSessionCookie } from "@/lib/server/auth";
import { adminDemoEnabled, createAdminDemoSession, readAdminDemoSession } from "@/lib/server/admin-demo-session";
import { error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET() { return json({ enabled: adminDemoEnabled() }); }

export function POST(request: NextRequest) {
  if (!adminDemoEnabled()) return error("Not found.", 404);
  if (!validMutation(request)) return error("Invalid request.", 403);
  const session = createAdminDemoSession();
  const response = NextResponse.json({ user: publicAdmin(readAdminDemoSession(session.token)!) }, { headers: { "Cache-Control": "private, no-store" } });
  setSessionCookie(response, "admin", session.token, session.maxAge);
  return response;
}
