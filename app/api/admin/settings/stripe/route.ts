import { CredentialStorageError } from "@/lib/server/credential-bindings";
import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { saveStripeSettings, StripeError, stripeSettingsStatus } from "@/lib/server/stripe";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json(stripeSettingsStatus(request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof StripeError || cause instanceof CredentialStorageError ? cause.message : "Could not read Stripe settings.", 500); }
}

async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (typeof body?.enabled !== "boolean" || (body.secretKey !== undefined && typeof body.secretKey !== "string") ||
    (body.webhookSecret !== undefined && typeof body.webhookSecret !== "string")) return error("Invalid Stripe settings.");
  if (body.removeSecrets !== undefined && (!Array.isArray(body.removeSecrets) || body.removeSecrets.some(field => typeof field !== "string"))) return error("Choose valid credentials to remove.");
  try { return json(await saveStripeSettings({ enabled: body.enabled, secretKey: body.secretKey, webhookSecret: body.webhookSecret, removeSecrets: body.removeSecrets as string[] | undefined }, actor.id, request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof StripeError || cause instanceof CredentialStorageError ? cause.message : "Could not save Stripe settings.", cause instanceof CredentialStorageError ? cause.status : cause instanceof StripeError ? 400 : 503); }
}

export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
