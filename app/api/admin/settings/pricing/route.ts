import type { NextRequest } from "next/server";
import { adminRoute } from "@/lib/server/admin-route";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { parsePricingUpdate } from "@/lib/pricing";
import { readPricingSettings, savePricingSettings } from "@/lib/server/pricing";

export const runtime = "nodejs";
function handleGET(request: NextRequest) {
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner" && actor.role !== "admin") return error("Owner or admin access required.", 403);
  try { return json(readPricingSettings()); } catch { return error("Unable to read the saved pricing rules. Contact the store administrator.", 503); }
}
async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role !== "owner" && actor.role !== "admin") return error("Owner or admin access required.", 403);
  const input = parsePricingUpdate(await bodyObject(request));
  if (!input) return error("Check pricing rules: markup 0–10,000% (up to 2 decimals), minimum markup 0–1,000,000 CNY (up to 2 decimals), a positive exchange rate up to 1,000,000 (up to 6 decimals), and a supported rounding policy are required.");
  try {
    const saved = savePricingSettings(input);
    return saved ? json(saved) : error("Pricing rules changed in another tab. Reload before saving.", 409);
  } catch { return error("Unable to save pricing rules. Contact the store administrator.", 503); }
}
export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
