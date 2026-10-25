import type { NextRequest } from "next/server";
import { adminRoute } from "@/lib/server/admin-route";
import { ADMIN_COOKIE, adminFromRequest } from "@/lib/server/auth";
import { error, json, validMutation } from "@/lib/server/http";
import { PrintineApiError } from "@/lib/server/printine";
import { confirmAuthenticatorEnrollment, paymentSecurityStatus, regenerateRecoveryCodes, removeAuthenticator, setPaymentProtection, startAuthenticatorEnrollment, startAuthenticatorRecovery } from "@/lib/server/payment-security";

export const runtime = "nodejs";
const fields: Record<string, string[]> = {
  start_enrollment: ["password", "code"], confirm_enrollment: ["code"],
  set_protection: ["password", "code", "enabled", "version"],
  regenerate_codes: ["password", "code"], start_recovery: ["password", "recoveryCode"],
  remove_authenticator: ["password", "code"],
};
async function securityBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) throw new PrintineApiError("Send a JSON security request.", 400);
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 4096) { await reader.cancel(); throw new PrintineApiError("Security request is too large.", 413); }
      chunks.push(part.value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    const row = body as Record<string, unknown>, allowed = typeof row.action === "string" && Object.hasOwn(fields, row.action) ? fields[row.action] : undefined;
    if (!allowed || Object.keys(row).some(key => key !== "action" && !allowed.includes(key))) throw new Error();
    return row;
  } catch (cause) {
    if (cause instanceof PrintineApiError) throw cause;
    throw new PrintineApiError("Invalid security request.", 400);
  } finally { reader.releaseLock(); }
}
function failure(cause: unknown) { return error(cause instanceof PrintineApiError ? cause.message : "Payment security is unavailable. Try again or contact the store administrator.", cause instanceof PrintineApiError ? cause.status : 503); }
function handleGET(request: NextRequest) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  try { return json(paymentSecurityStatus(actor)); } catch (cause) { return failure(cause); }
}
async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.status !== "active" || !["owner", "admin"].includes(actor.role)) return error("Owner or admin access required.", 403);
  try {
    const body = await securityBody(request), session = request.cookies.get(ADMIN_COOKIE)?.value;
    switch (body.action) {
      case "start_enrollment": return json(await startAuthenticatorEnrollment(actor, session, body.password, body.code));
      case "confirm_enrollment": return json(confirmAuthenticatorEnrollment(actor, session, body.code));
      case "set_protection": return json(setPaymentProtection(actor, session, body.password, body.code, body.enabled, body.version));
      case "regenerate_codes": return json(regenerateRecoveryCodes(actor, session, body.password, body.code));
      case "start_recovery": return json(await startAuthenticatorRecovery(actor, session, body.password, body.recoveryCode));
      case "remove_authenticator": return json(removeAuthenticator(actor, session, body.password, body.code));
      default: return error("Choose a security action.");
    }
  } catch (cause) { return failure(cause); }
}
export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
