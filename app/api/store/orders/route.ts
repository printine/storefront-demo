import type { NextRequest } from "next/server";
import { createDemoOrder } from "@/lib/server/demo-orders";
import { customerFromRequest } from "@/lib/server/auth";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid checkout request.");
  try { return json(createDemoOrder(body as Parameters<typeof createDemoOrder>[0], customerFromRequest(request)?.id ?? null, customizationOwners(request)), 201); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not create order.", 409); }
}
