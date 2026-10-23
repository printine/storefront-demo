import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { FileError, getFile, updateFile } from "@/lib/server/content-files";
export const runtime = "nodejs";
async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json({ file: getFile((await context.params).id) }); }
  catch (cause) { if (cause instanceof FileError) return error(cause.message, cause.status); throw cause; }
}
async function handlePATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request); if (!body) return error("Invalid JSON body.");
  try { return json({ file: updateFile((await context.params).id, body) }); }
  catch (cause) { if (cause instanceof FileError) return error(cause.message, cause.status); throw cause; }
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
