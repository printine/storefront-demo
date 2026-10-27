import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";
import { menuResources } from "@/lib/server/menus";
export const runtime = "nodejs";
function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json({ resources: menuResources() });
}

export const GET = adminRoute(handleGET);
