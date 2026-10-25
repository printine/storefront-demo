import { appAuthBody } from "@/lib/server/app-auth-http";
import { enforceTurnstile, turnstileFailure } from "@/lib/server/turnstile";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { createCustomerSession, loginCustomer, publicCustomer, setSessionCookie } from "@/lib/server/auth";
import { customerSignInMethods } from "@/lib/server/google-auth";
import { cleanEmail, error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await appAuthBody(request);
  const email = cleanEmail(body?.email);
  const password = body?.password;
  if (!email || typeof password !== "string") return error("Enter a valid email and password.");
  try { await enforceTurnstile(request, body!, "customer_login"); } catch (cause) { return turnstileFailure(cause); }
  const customer = loginCustomer(email, password);
  if (!customer) return error("Incorrect credentials or account unavailable.", 401);
  const session = createCustomerSession(customer.id);
  const response = NextResponse.json({ customer: { ...publicCustomer(customer), ...customerSignInMethods(customer.id) } }, { headers: { "Cache-Control": "no-store" } });
  setSessionCookie(response, "customer", session.token, session.maxAge);
  return response;
}
