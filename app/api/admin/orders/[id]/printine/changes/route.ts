import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { queryOrderChanges, requestOrderChange } from "@/lib/server/printine-fulfillment";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const groupId = (v: unknown): v is string => typeof v === "string" && /^fo_[a-f0-9-]{36}$/.test(v);
export async function GET(request: NextRequest, context: Context) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const group = request.nextUrl.searchParams.get("fulfillmentOrderId");
  if (!groupId(group)) return error("Choose a fulfillment order.", 422);
  try { return json(await queryOrderChanges((await context.params).id, group)); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Query failed.", cause instanceof PrintineApiError ? cause.status : 502); }
}
export async function POST(request: NextRequest, context: Context) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body || !groupId(body.fulfillmentOrderId) || !["submit", "confirm", "withdraw"].includes(String(body.action)) || !body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) return error("Invalid change action.", 422);
  try { return json({ change: await requestOrderChange((await context.params).id, body.fulfillmentOrderId, body.action as "submit" | "confirm" | "withdraw", body.payload as Record<string, unknown>, typeof body.changeId === "string" ? body.changeId : undefined) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Result unknown. Reconcile before retrying.", cause instanceof PrintineApiError ? cause.status : 502); }
}
