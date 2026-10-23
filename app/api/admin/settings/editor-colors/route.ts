import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { parseEditorColorConfig } from "@/lib/editor-colors";
import { readEditorColors, saveEditorColors } from "@/lib/server/editor-colors";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json(readEditorColors());
}

async function handlePUT(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const config = parseEditorColorConfig(await bodyObject(request));
  if (!config) return error("Use up to 64 unique HEX colors (#RGB or #RRGGBB) and names of at most 40 characters.");
  const saved = saveEditorColors(config);
  return saved ? json(saved) : error("Colors changed in another tab. Reload the saved palette before saving.", 409);
}

export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
