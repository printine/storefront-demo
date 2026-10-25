import { CredentialStorageError } from "@/lib/server/credential-bindings";
import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { listWebhookLogs } from "@/lib/server/webhook-logs";
import { saveWebhookSecret,removeWebhookSecret } from "@/lib/server/printine-fulfillment";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
function authorize(request: NextRequest) {
  const actor = adminFromRequest(request);
  return !actor ? error("Sign in required.", 401) : actor.role === "staff" ? error("Owner or admin access required.", 403) : null;
}
function handleGET(request: NextRequest) {
  const denied = authorize(request); if (denied) return denied;
  return json(listWebhookLogs(request.nextUrl.searchParams));
}
async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const denied = authorize(request); if (denied) return denied;
  const body = await bodyObject(request);
  if (typeof body?.signingSecret !== "string") return error("Signing secret required.");
  try { return json(await saveWebhookSecret(body.signingSecret)); }
  catch (cause) { return cause instanceof PrintineApiError || cause instanceof CredentialStorageError ? error(cause.message, cause.status) : error("Could not save signing secret.", 500); }
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);

function handleDELETE(request:NextRequest){const denied=authorize(request);if(denied)return denied;try{return json(removeWebhookSecret());}catch{return error('This signing secret is deployment managed or could not be removed.',409);}}
export const DELETE=adminRoute(handleDELETE);
