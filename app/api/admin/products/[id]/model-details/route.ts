import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";
import { getModelDetails } from "@/lib/server/model-details";
import { ProductError } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json({ details: await getModelDetails((await context.params).id) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not load Model details.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 500); }
}

export const GET = adminRoute(handleGET);
