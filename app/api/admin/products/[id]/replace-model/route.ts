import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { ProductError, replaceModel } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (typeof body?.modelId !== "string" || body.confirmReset !== true) return error("Confirm that replacing the model clears old options, SKUs and prices.");
  try { return json({ product: await replaceModel((await context.params).id, body.modelId) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not replace model.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 500); }
}

export const POST = adminRoute(handlePOST);
