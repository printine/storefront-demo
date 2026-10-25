import type { NextRequest } from "next/server";
import { adminRoute } from "@/lib/server/admin-route";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { getProduct, listProducts, ProductError } from "@/lib/server/products";
import { checkModelUpdates, confirmModelUpdates, modelUpdateStatuses, reviewModelUpdates } from "@/lib/server/model-updates";
export const runtime = "nodejs";
function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const id = request.nextUrl.searchParams.get("productId"), product = id ? getProduct(id) : null;
  return json({ updates: modelUpdateStatuses(id ? product ? [product] : [] : listProducts()) });
}
async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner" && actor.role !== "admin") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  try {
    if (body?.action === "check") return json(await checkModelUpdates(body.productIds, body.force === true));
    if (body?.action === "review") return json(await reviewModelUpdates(body.productIds));
    if (body?.action === "confirm") return json(await confirmModelUpdates(body.items));
    return error("Choose check, review or confirm.", 422);
  } catch (cause) { return error(cause instanceof ProductError ? cause.message : "Could not process template updates. Refresh and retry.", cause instanceof ProductError ? cause.status : 500); }
}
export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
