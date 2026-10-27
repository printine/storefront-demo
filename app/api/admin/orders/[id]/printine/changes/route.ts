import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { queryOrderChanges, requestOrderChange } from "@/lib/server/printine-fulfillment";
import { PrintineApiError } from "@/lib/server/printine";
import { listPrintineChangeEvents } from "@/lib/server/printine-change-events";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const groupId = (v: unknown): v is string => typeof v === "string" && /^fo_[a-f0-9-]{36}$/.test(v);
async function handleGET(request: NextRequest, context: Context) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const group = request.nextUrl.searchParams.get("fulfillmentOrderId");
  if (!groupId(group)) return error("Choose a fulfillment order.", 422);
  try { return json(await queryOrderChanges((await context.params).id, group)); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Query failed.", cause instanceof PrintineApiError ? cause.status : 502); }
}
async function handlePOST(request: NextRequest, context: Context) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body || !groupId(body.fulfillmentOrderId) || !["submit", "confirm", "withdraw"].includes(String(body.action)) || !body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) return error("Invalid change action.", 422);
  try {
    const orderId = (await context.params).id;
    const change = await requestOrderChange(orderId, body.fulfillmentOrderId, body.action as "submit" | "confirm" | "withdraw", body.payload as Record<string, unknown>, typeof body.changeId === "string" ? body.changeId : undefined, actor.name);
    return json({ change, timeline_events: listPrintineChangeEvents(orderId) });
  }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Result unknown. Reconcile before retrying.", cause instanceof PrintineApiError ? cause.status : 502); }
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
