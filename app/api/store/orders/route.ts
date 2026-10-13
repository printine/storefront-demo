import type { NextRequest } from "next/server";
import { createDemoOrder, getDemoOrderForAdmin } from "@/lib/server/demo-orders";
import { submitFulfillment } from "@/lib/server/printine-fulfillment";
import { listFulfillmentOrders } from "@/lib/server/fulfillment-orders";
import { PrintineApiError } from "@/lib/server/printine";
import { customerFromRequest } from "@/lib/server/auth";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { getDb } from "@/lib/server/db";
import { prepareEasyOrderDesigns } from "@/lib/server/easy-order-designs";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid checkout request.");
  try {
    const owners = customizationOwners(request);
    // Accepted retries must use the original frozen order, even after the source work is retired.
    const existing = typeof body.idempotencyKey === "string" && getDb().prepare("SELECT id FROM demo_orders WHERE idempotency_key=?").get(body.idempotencyKey);
    const easyDesigns = existing ? undefined : await prepareEasyOrderDesigns(body.cart, owners, request.nextUrl.origin);
    const saved = createDemoOrder(body as Parameters<typeof createDemoOrder>[0], customerFromRequest(request)?.id ?? null, owners, easyDesigns);
    for (const group of listFulfillmentOrders(saved.order.id).filter((entry) => entry.provider === "printine")) {
      try { await submitFulfillment(saved.order.id, group.id); }
      catch { /* Checkout is saved; each frozen request and original key remain available for retry. */ }
    }
    return json({ ...saved, order: getDemoOrderForAdmin(saved.order.id) ?? saved.order }, 201);
  }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not create order.", cause instanceof PrintineApiError ? cause.status : 409); }
}
