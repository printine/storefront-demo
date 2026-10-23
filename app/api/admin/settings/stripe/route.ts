import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { saveStripeSettings, StripeError, stripeSettingsStatus } from "@/lib/server/stripe";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json(stripeSettingsStatus(request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not read Stripe settings.", 500); }
}

async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (typeof body?.enabled !== "boolean" || (body.secretKey !== undefined && typeof body.secretKey !== "string") ||
    (body.webhookSecret !== undefined && typeof body.webhookSecret !== "string")) return error("Invalid Stripe settings.");
  try { return json(await saveStripeSettings({ enabled: body.enabled, secretKey: body.secretKey, webhookSecret: body.webhookSecret }, actor.id, request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not save Stripe settings.", cause instanceof StripeError ? 400 : 500); }
}

export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
