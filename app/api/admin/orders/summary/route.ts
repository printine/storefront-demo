import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { countUnfulfilledOrders } from "@/lib/server/fulfillment-orders";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  return json({ unfulfilled: countUnfulfilledOrders() });
}

export const GET = adminRoute(handleGET);
