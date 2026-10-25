import { enforceTurnstile, turnstileFailure } from "@/lib/server/turnstile";
import type { NextRequest } from "next/server";
import { loginCustomer, publicCustomer } from "@/lib/server/auth";
import { createAppSession } from "@/lib/server/app-tokens";
import { appAuthBody, appAuthJson } from "@/lib/server/app-auth-http";
import { cleanEmail, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return appAuthJson({ error: "Invalid request." }, 403);
  const body = await appAuthBody(request), email = cleanEmail(body?.email), password = body?.password;
  if (!email || typeof password !== "string" || !password.length || password.length > 128)
    return appAuthJson({ error: "Enter a valid email and password." }, 400);
  // Reuse the existing password verification, active status and email lockout.
  try { await enforceTurnstile(request, body!, "customer_login"); } catch (cause) { return turnstileFailure(cause); }
  const customer = loginCustomer(email, password);
  if (!customer) return appAuthJson({ error: "Incorrect credentials or account unavailable." }, 401);
  return appAuthJson({ ...createAppSession(customer.id), customer: publicCustomer(customer) });
}
