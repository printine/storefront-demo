import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { bulkUpdateDemoOrders, type BulkOrderAction } from "@/lib/server/order-bulk";
import { FulfillmentError, type FulfillmentStatus } from "@/lib/server/order-fulfillment";

export const runtime = "nodejs";
const statuses: FulfillmentStatus[] = ["unfulfilled", "in_progress", "fulfilled", "on_hold", "delivered"];

function parseAction(body: Record<string, unknown> | null): BulkOrderAction | null {
  if (!body || !Array.isArray(body.orderIds) || !body.orderIds.every((id) => typeof id === "string")) return null;
  const orderIds = body.orderIds as string[];
  if ((body.action === "add_tags" || body.action === "remove_tags") && Array.isArray(body.tags) && body.tags.every((tag) => typeof tag === "string")) {
    return { action: body.action, orderIds, tags: body.tags as string[] };
  }
  if (body.action === "mark" && typeof body.status === "string" && statuses.includes(body.status as FulfillmentStatus)) {
    if (body.reason !== undefined && typeof body.reason !== "string") return null;
    if (body.detail !== undefined && typeof body.detail !== "string") return null;
    return { action: "mark", orderIds, status: body.status as FulfillmentStatus, reason: body.reason as string | undefined, detail: body.detail as string | undefined };
  }
  return null;
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const action = parseAction(await bodyObject(request));
  if (!action) return error("Choose a valid bulk action.");
  try {
    return json(bulkUpdateDemoOrders(actor.name, action));
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Could not update orders.", cause instanceof FulfillmentError ? cause.status : 500);
  }
}

export const POST = adminRoute(handlePOST);
