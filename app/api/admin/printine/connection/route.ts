import { CredentialStorageError } from "@/lib/server/credential-bindings";
import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { connectionStatus, disconnect, PrintineApiError, validateAndSaveConnection, verifySavedConnection } from "@/lib/server/printine";

export const runtime = "nodejs";

function responseError(cause: unknown) {
  return error(cause instanceof PrintineApiError || cause instanceof CredentialStorageError ? cause.message : "Printine connection failed. Try again later.", cause instanceof PrintineApiError || cause instanceof CredentialStorageError ? cause.status : 502);
}

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json(connectionStatus());
}

async function handlePOST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  try {
    if (body?.action === "verify") return json(await verifySavedConnection());
    if (body?.action === "connect" && typeof body.apiKey === "string") return json(await validateAndSaveConnection(body.apiKey));
    return error("Invalid connection action.");
  } catch (cause) { return responseError(cause); }
}

function handleDELETE(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  disconnect();
  return json(connectionStatus());
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
export const DELETE = adminRoute(handleDELETE);
