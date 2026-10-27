import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { updateDemoOrderAddress, updateDemoOrderAdminNote } from "@/lib/server/demo-orders";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handlePATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (body && Object.hasOwn(body, "note")) {
    if (typeof body.note !== "string" || body.note.trim().length > 3000) return error("Note must be 3,000 characters or fewer.");
    const note = updateDemoOrderAdminNote((await context.params).id, body.note.trim());
    return note ? json({ note }) : error("Order not found.", 404);
  }
  if (!body || !body.address || typeof body.address !== "object" || Array.isArray(body.address)) return error("Invalid shipping address.");
  try {
    const order = updateDemoOrderAddress((await context.params).id, body.address as Record<string, unknown>);
    return order ? json({ address: order.address, addressUpdatedAt: order.addressUpdatedAt }) : error("Order not found.", 404);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Invalid shipping address.");
  }
}

export const PATCH = adminRoute(handlePATCH);
