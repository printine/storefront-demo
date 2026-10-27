import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { inspectModelUpgrade, upgradeModelVersion } from "@/lib/server/model-version-upgrade";
import { ProductError } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";
export const runtime = "nodejs";
const failure = (cause: unknown) => error(cause instanceof Error ? cause.message : "Could not read the Model upgrade.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 502);

async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  try { return json(await inspectModelUpgrade((await context.params).id)); } catch (cause) { return failure(cause); }
}
async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body || !Number.isSafeInteger(body.currentVersion) || !Number.isSafeInteger(body.latestVersion) || typeof body.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(body.fingerprint)) return error("Review the upgrade plan first.");
  try { return json({ product: await upgradeModelVersion((await context.params).id, body as { currentVersion: number; latestVersion: number; fingerprint: string }) }); }
  catch (cause) { return failure(cause); }
}

export const GET = adminRoute(handleGET);
export const POST = adminRoute(handlePOST);
