import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { error, json, validMutation } from "@/lib/server/http";
import { ProductError, refreshDesign } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  try { return json({ product: await refreshDesign((await context.params).id) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not refresh design work.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 500); }
}

export const POST = adminRoute(handlePOST);
