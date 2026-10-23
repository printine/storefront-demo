import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { changeOrderFulfillment, FulfillmentError, type FulfillmentAction } from "@/lib/server/order-fulfillment";

export const runtime = "nodejs";

function parseAction(body: Record<string, unknown> | null): FulfillmentAction | null {
  if (!body) return null;
  if (body.action === "unfulfilled") return { action: "unfulfilled" };
  if (body.action === "in_progress") return { action: "in_progress" };
  if (body.action === "delivered") return { action: "delivered" };
  if (body.action === "hold" && typeof body.reason === "string" && typeof body.detail === "string") {
    return { action: "hold", reason: body.reason, detail: body.detail };
  }
  if (body.action === "release" && Array.isArray(body.holdIds) && body.holdIds.every((id) => typeof id === "string")) {
    return { action: "release", holdIds: body.holdIds as string[] };
  }
  if (body.action === "fulfill" && Array.isArray(body.tracking) && body.tracking.every((row) => row && typeof row === "object" && !Array.isArray(row) && typeof row.number === "string" && typeof row.carrier === "string")) {
    return { action: "fulfill", tracking: body.tracking as { number: string; carrier: string }[] };
  }
  return null;
}

async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const action = parseAction(await bodyObject(request));
  if (!action) return error("Choose a valid fulfillment action.");
  try {
    const fulfillment = changeOrderFulfillment((await context.params).id, actor.name, action);
    return json({ fulfillment });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not update fulfillment.", cause instanceof FulfillmentError ? cause.status : 500);
  }
}

export const POST = adminRoute(handlePOST);
