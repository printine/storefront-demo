import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { clearSessionCookie, revokeCustomerSession } from "@/lib/server/auth";
import { error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  revokeCustomerSession(request);
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  if (!request.headers.has("authorization")) clearSessionCookie(response, "customer");
  return response;
}
