import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { parseShippingConfig, readShippingConfig, saveShippingConfig } from "@/lib/server/shipping";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json(readShippingConfig());
}

async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const input = parseShippingConfig(await bodyObject(request));
  if (!input) return error("Check zones, countries, methods, prices, and delivery days.");
  const saved = saveShippingConfig(input);
  return saved ? json(saved) : error("Shipping settings changed in another tab. Reload before saving.", 409);
}

export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
