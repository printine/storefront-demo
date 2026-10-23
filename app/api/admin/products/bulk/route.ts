import type { NextRequest } from "next/server";
import { adminRoute } from "@/lib/server/admin-route";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { bulkProductStatus } from "@/lib/server/product-bulk-status";
import { ProductError } from "@/lib/server/products";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner" && actor.role !== "admin") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  try { return json(await bulkProductStatus(body.productIds, body.status)); }
  catch (cause) { return error(cause instanceof ProductError ? cause.message : "Could not update products. Refresh and retry.", cause instanceof ProductError ? cause.status : 500); }
}

export const POST = adminRoute(handlePOST);
