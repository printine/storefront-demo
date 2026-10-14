import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { customizationContext } from "@/lib/server/customization";
import { createOrLoadDraft, customizationOwner, customizationOwners, customizationContextForOwnedDraft, CustomizationDraftError, setCustomizationCookie } from "@/lib/server/customization-drafts";
import { reuseDraftForVariant } from "@/lib/server/customization-reuse";
import { currentPreviewForProduct } from "@/lib/server/customization-previews";
import { bodyObject, error, validMutation } from "@/lib/server/http";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (!validMutation(request)) return error("Invalid request.", 403);
  const body = await bodyObject(request);
  if (!body || typeof body.productId !== "string" || typeof body.variantId !== "string") return error("Choose a product and specification.");
  if (body.draftId !== undefined && (typeof body.draftId !== "string" || !/^cd_[a-f0-9-]{36}$/.test(body.draftId))) return error("Invalid design draft.");
  if (body.reuseFromDraftId !== undefined && (typeof body.reuseFromDraftId !== "string" || !/^cd_[a-f0-9-]{36}$/.test(body.reuseFromDraftId) || body.draftId !== undefined)) return error("Invalid design to reuse.");
  const saved = body.draftId ? await customizationContextForOwnedDraft(customizationOwners(request), body.draftId as string, body.productId, body.variantId) : null;
  if (body.draftId && !saved) return error("This saved design or its template is unavailable.", 409);
  const context = saved?.context ?? await customizationContext(body.productId, body.variantId, body.reuseFromDraftId !== undefined);
  if (!context) return error("This Model version or specification is unavailable.", 409);
  const owner = saved?.owner ?? customizationOwner(request, true)!;
  let draft;
  try { draft = body.reuseFromDraftId ? reuseDraftForVariant(owner, customizationOwners(request), context, body.reuseFromDraftId as string)
    : createOrLoadDraft(owner, context, body.draftId as string | undefined); }
  catch (cause) { return error(cause instanceof CustomizationDraftError ? cause.message : "Could not start the design draft.", cause instanceof CustomizationDraftError ? cause.status : 500); }
  const summary = body.reuseFromDraftId && request.nextUrl.searchParams.get("response") === "summary";
  const response = NextResponse.json({ ...(summary ? { id: draft.id, revision: draft.revision } : draft),
    ...(body.reuseFromDraftId ? { preview: currentPreviewForProduct(owner, context, draft.id, !summary) } : {}) }, { headers: { "Cache-Control": "no-store" } });
  setCustomizationCookie(response, owner);
  return response;
}
