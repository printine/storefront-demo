import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { error, json } from "@/lib/server/http";
import { PrintineApiError, printineRequest } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handleGET(request: NextRequest) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const kind = request.nextUrl.searchParams.get("kind");
  if (kind !== "model" && kind !== "design_product") return error("Invalid catalog source.");
  const page = Math.max(1, Math.min(1000, Number(request.nextUrl.searchParams.get("page")) || 1));
  const requestedLimit = request.nextUrl.searchParams.get("limit");
  const limit = requestedLimit === null ? 24 : Number(requestedLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 24) return error("Invalid catalog page size.");
  const query = (request.nextUrl.searchParams.get("q") || "").trim().slice(0, 100);
  const path = kind === "model" ? "/v1/models" : "/v1/design-products";
  try {
    const result = await printineRequest(`${path}?page=${page}&limit=${limit}${query ? `&q=${encodeURIComponent(query)}` : ""}`);
    const payload = await result.json() as Record<string, unknown>;
    return json(payload);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : "Cannot load Printine catalog.", cause instanceof PrintineApiError ? cause.status : 502);
  }
}

export const GET = adminRoute(handleGET);
