import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { ADMIN_COOKIE, adminFromRequest } from "@/lib/server/auth";
import { error, json, validMutation } from "@/lib/server/http";
import { payPrintineIntent, requestPrintineRequote, requirePaymentAdmin, reviewPrintinePayments } from "@/lib/server/printine-payments";
import { PrintineApiError } from "@/lib/server/printine";
import { authorizePrintinePayments, paymentProtectionStatus } from "@/lib/server/payment-security";
export const runtime = "nodejs";
async function paymentBody(request: NextRequest): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.startsWith("application/json") || !request.body) throw new PrintineApiError("Send a JSON payment request.", 400);
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 16000) { await reader.cancel(); throw new PrintineApiError("Payment request is too large.", 413); }
      chunks.push(part.value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
    const row = body as Record<string, unknown>;
    const allowed = row.action === "requote" ? ["action", "orderId", "fulfillmentOrderId", "quoteId"]
      : row.action === "pay" ? ["action", "intentId", "authorizationToken", "acceptedQuote"]
      : row.action === "authorize" ? ["action", "intentIds", "code"] : ["action", "orderIds", "fulfillmentOrderId"];
    if (Object.keys(row).some(key => !allowed.includes(key))) throw new PrintineApiError("Payment requests contain only reviewed payment IDs or order selection.", 400);
    return row;
  } catch (cause) {
    if (cause instanceof PrintineApiError) throw cause;
    throw new PrintineApiError("Invalid payment request.", 400);
  } finally { reader.releaseLock(); }
}
async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  try {
    requirePaymentAdmin(actor);
    const body = await paymentBody(request);
    if (body?.action === "review") return json({ items: await reviewPrintinePayments(actor, body.orderIds, body.fulfillmentOrderId), protection: paymentProtectionStatus(actor) });
    if (body?.action === "requote") return json(await requestPrintineRequote(actor, body.orderId, body.fulfillmentOrderId, body.quoteId));
    const sessionToken = request.cookies?.get(ADMIN_COOKIE)?.value;
    if (body?.action === "authorize") return json(authorizePrintinePayments(actor, sessionToken, body.intentIds, body.code));
    if (body?.action === "pay") return json(await payPrintineIntent(actor, body.intentId, { sessionToken, authorizationToken: body.authorizationToken, acceptedQuote: body.acceptedQuote }));
    return error("Choose review, requote, authorize, or pay.");
  } catch (cause) { return error(cause instanceof PrintineApiError ? cause.message : "Payment request failed.", cause instanceof PrintineApiError ? cause.status : 502); }
}

export const POST = adminRoute(handlePOST);
