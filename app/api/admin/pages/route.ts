import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { bulkPages, listPages, PageError, savePage } from "@/lib/server/pages";
export const runtime = "nodejs";
export function GET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json(listPages(request.nextUrl.searchParams));
}
async function mutate(request: NextRequest, bulk: boolean) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  try { return bulk ? json({ updated: bulkPages(body) }) : json({ page: savePage(body, null) }, 201); }
  catch (cause) { if (cause instanceof PageError) return error(cause.message, cause.status); throw cause; }
}
export const POST = (request: NextRequest) => mutate(request, false);
export const PATCH = (request: NextRequest) => mutate(request, true);
