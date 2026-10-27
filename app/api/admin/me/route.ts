import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest, publicAdmin } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  const user = adminFromRequest(request);
  return user ? json({ user: publicAdmin(user) }) : error("Sign in required.", 401);
}

export const GET = adminRoute(handleGET);
