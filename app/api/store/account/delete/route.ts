import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { customerFromRequest, clearSessionCookie } from "@/lib/server/auth";
import { accountDeletionRequirements, deleteCustomerAccount } from "@/lib/server/account-deletion";
import { appAuthBody } from "@/lib/server/app-auth-http";
import { error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export function GET(request: NextRequest) {
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const requirements = accountDeletionRequirements(customer.id);
  return requirements ? json(requirements) : error("Sign in required.", 401);
}

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const customer = customerFromRequest(request);
  if (!customer) return error("Sign in required.", 401);
  const body = await appAuthBody(request);
  if (!body) return error("Send a valid JSON request no larger than 4096 bytes.");
  try {
    const result = deleteCustomerAccount(request, customer.id, body);
    if (!("ok" in result)) return json({ error: result.error, ...(result.code ? { code: result.code } : {}) }, result.status);
    const response = NextResponse.json({ ok: true, deleted: true }, { headers: { "Cache-Control": "no-store" } });
    clearSessionCookie(response, "customer");
    return response;
  } catch {
    return error("Could not delete the account. Please try again.", 500);
  }
}
