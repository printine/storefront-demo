import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { listMenus, MenuError, saveMenu } from "@/lib/server/menus";
export const runtime = "nodejs";

export function GET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json({ menus: listMenus() });
}
export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  try { return json({ menu: saveMenu(body, null) }, 201); }
  catch (cause) { if (cause instanceof MenuError) return error(cause.message, cause.status); throw cause; }
}
