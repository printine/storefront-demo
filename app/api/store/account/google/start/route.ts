import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { beginGoogleSignIn, GOOGLE_STATE_COOKIE, safeReturnTo } from "@/lib/server/google-auth";
import { publicOrigin } from "@/lib/server/integrations";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  try {
    const { url, cookie, maxAge } = beginGoogleSignIn(origin, safeReturnTo(request.nextUrl.searchParams.get("returnTo")));
    const response = NextResponse.redirect(url, 302);
    response.headers.set("Cache-Control", "no-store");
    response.cookies.set(GOOGLE_STATE_COOKIE, cookie, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/store/account/google", maxAge });
    return response;
  } catch {
    return NextResponse.redirect(new URL("/account?auth_error=unavailable", publicOrigin(origin)), 302);
  }
}
