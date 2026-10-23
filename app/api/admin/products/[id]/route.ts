import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";
import { deleteProduct, getProduct, ProductError, saveProduct } from "@/lib/server/products";
import { PrintineApiError } from "@/lib/server/printine";

export const runtime = "nodejs";

async function handleGET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!adminFromRequest(request)) return error("Sign in required.", 401);
  const product = getProduct((await context.params).id);
  return product ? json({ product }) : error("Product not found.", 404);
}

async function handlePATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  if (!body) return error("Invalid JSON body.");
  try { return json({ product: await saveProduct((await context.params).id, body) }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not save product.", cause instanceof ProductError || cause instanceof PrintineApiError ? cause.status : 500); }
}

async function handleDELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  if (actor.role === "staff") return error("Owner or admin access required.", 403);
  const body = await bodyObject(request);
  try { deleteProduct((await context.params).id, typeof body?.confirmName === "string" ? body.confirmName : ""); return json({ deleted: true }); }
  catch (cause) { return error(cause instanceof Error ? cause.message : "Could not delete product.", cause instanceof ProductError ? cause.status : 500); }
}

export const GET = adminRoute(handleGET);
export const PATCH = adminRoute(handlePATCH);
export const DELETE = adminRoute(handleDELETE);
