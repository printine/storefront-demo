import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { createCustomerSession, setSessionCookie } from "@/lib/server/auth";
import { completeGoogleSignIn, GoogleAuthError, GOOGLE_STATE_COOKIE } from "@/lib/server/google-auth";
import { publicOrigin } from "@/lib/server/integrations";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  let response: NextResponse;
  try {
    const result = await completeGoogleSignIn(origin, request.nextUrl.searchParams, request.cookies.get(GOOGLE_STATE_COOKIE)?.value);
    const target = new URL(result.returnTo, publicOrigin(origin));
    if (result.outcome === "linked" || result.outcome === "linked_password_removed") target.searchParams.set("google", result.outcome === "linked" ? "linked" : "password_removed");
    response = NextResponse.redirect(target, 303);
    const session = createCustomerSession(result.customerId);
    setSessionCookie(response, "customer", session.token, session.maxAge);
  } catch (cause) {
    const code = cause instanceof GoogleAuthError ? cause.code : "exchange";
    response = NextResponse.redirect(new URL(`/account?auth_error=${code}`, publicOrigin(origin)), 303);
  }
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(GOOGLE_STATE_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/store/account/google", maxAge: 0 });
  return response;
}
