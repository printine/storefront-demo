import { CredentialStorageError } from "@/lib/server/credential-bindings";
import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { GoogleAuthError, googleSettingsStatus, saveGoogleSettings } from "@/lib/server/google-auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json(googleSettingsStatus(request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof GoogleAuthError || cause instanceof CredentialStorageError ? cause.message : "Could not read Google settings.", 500); }
}

async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (typeof body?.enabled !== "boolean" || typeof body.clientId !== "string" || (body.clientSecret !== undefined && typeof body.clientSecret !== "string")) return error("Invalid Google settings.");
  if (body.removeSecrets !== undefined && (!Array.isArray(body.removeSecrets) || body.removeSecrets.some(field => typeof field !== "string"))) return error("Choose valid credentials to remove.");
  try { return json(await saveGoogleSettings({ enabled: body.enabled, clientId: body.clientId, clientSecret: body.clientSecret, removeSecrets: body.removeSecrets as string[] | undefined }, actor.id, request.nextUrl.origin)); }
  catch (cause) { return error(cause instanceof GoogleAuthError || cause instanceof CredentialStorageError ? cause.message : "Could not save Google settings.", cause instanceof CredentialStorageError ? cause.status : cause instanceof GoogleAuthError ? 400 : 503); }
}

export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
