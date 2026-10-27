import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { createProduct, listProducts, ProductError } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";

import { modelUpdateStatuses } from "@/lib/server/model-updates";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const products = listProducts();
  return json({ products, modelUpdates: modelUpdateStatuses(products) });
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body || !["model", "design_product", "manual"].includes(String(body.sourceKind))) return error("Choose a product source.");
  try {
    const product = await createProduct({
      sourceKind: body.sourceKind as "model" | "design_product" | "manual",
      sourceId: typeof body.sourceId === "string" ? body.sourceId : undefined,
      title: typeof body.title === "string" ? body.title : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      sku: typeof body.sku === "string" ? body.sku : undefined,
    });
    return json({ product }, 201);
  } catch (cause) { return error(cause instanceof Error ? cause.message : "Could not create product.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 500); }
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
