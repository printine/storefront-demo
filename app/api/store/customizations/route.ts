import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { customizationContext } from "@/lib/server/customization";
import { createOrLoadDraft, customizationOwner, setCustomizationCookie } from "@/lib/server/customization-drafts";
import { bodyObject, error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (!body || typeof body.productId !== "string" || typeof body.variantId !== "string") return error("Choose a product and specification.");
  const context = await customizationContext(body.productId, body.variantId);
  if (!context) return error("This Model version or specification is unavailable.", 409);
  const owner = customizationOwner(request, true)!;
  const draft = createOrLoadDraft(owner, context);
  const response = NextResponse.json(draft, { headers: { "Cache-Control": "no-store" } });
  setCustomizationCookie(response, owner);
  return response;
}
