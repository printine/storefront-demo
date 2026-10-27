import { adminRoute } from "@/lib/server/admin-route";
import type { NextRequest } from "next/server";
import { adminFromRequest } from "@/lib/server/auth";
import { createDemoOrderComment } from "@/lib/server/demo-orders";
import { bodyObject, error, json, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

async function handlePOST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const actor = adminFromRequest(request);
  if (!actor) return error("Sign in required.", 401);
  const body = await bodyObject(request);
  if (!body || typeof body.comment !== "string" || !body.comment.trim() || body.comment.trim().length > 2000) {
    return error("Comment must be between 1 and 2,000 characters.");
  }
  const comment = createDemoOrderComment((await context.params).id, actor, body.comment.trim());
  return comment ? json({ comment }, 201) : error("Order not found.", 404);
}

export const POST = adminRoute(handlePOST);
