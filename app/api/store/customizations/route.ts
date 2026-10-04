import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { customizationContext } from "@/lib/server/customization";
import { createOrLoadDraft, customizationOwner, CustomizationDraftError, setCustomizationCookie } from "@/lib/server/customization-drafts";
import { bodyObject, error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (!body || typeof body.productId !== "string" || typeof body.variantId !== "string") return error("Choose a product and specification.");
  const context = await customizationContext(body.productId, body.variantId);
  if (!context) return error("This Model version or specification is unavailable.", 409);
  const owner = customizationOwner(request, true)!;
  if (body.draftId !== undefined && (typeof body.draftId !== "string" || !/^cd_[a-f0-9-]{36}$/.test(body.draftId))) return error("Invalid design draft.");
  let draft;
  try { draft = createOrLoadDraft(owner, context, body.draftId as string | undefined); }
  catch (cause) { return error(cause instanceof CustomizationDraftError ? cause.message : "Could not start the design draft.", cause instanceof CustomizationDraftError ? cause.status : 500); }
  const response = NextResponse.json(draft, { headers: { "Cache-Control": "no-store" } });
  setCustomizationCookie(response, owner);
  return response;
}
