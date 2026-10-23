import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { bulkPages, getPage, PageError, savePage } from "@/lib/server/pages";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
async function handleGET(request: NextRequest, context: Context) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const page = getPage((await context.params).id);
  return page ? json({ page }) : error("Page not found.", 404);
}
async function mutate(request: NextRequest, context: Context, remove: boolean) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const { id } = await context.params;
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  try {
    if (remove) { bulkPages({ action: "delete", pages: [{ id, revision: body.revision }], confirmDelete: body.confirmDelete }); return json({ ok: true }); }
    return json({ page: savePage(body, id) });
  } catch (cause) { if (cause instanceof PageError) return error(cause.message, cause.status); throw cause; }
}
const handlePATCH = (request: NextRequest, context: Context) => mutate(request, context, false);
const handleDELETE = (request: NextRequest, context: Context) => mutate(request, context, true);

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
export const DELETE = adminRoute(handleDELETE);
