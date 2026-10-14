import type { NextRequest } from "next/server";
import { customizationOwners, customizationContextForOwnedDraft } from "@/lib/server/customization-drafts";
import { currentPreviewForProduct } from "@/lib/server/customization-previews";
import { customizationContext } from "@/lib/server/customization";
import { reusableDraftForProduct } from "@/lib/server/customization-reuse";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const productId = request.nextUrl.searchParams.get("productId") || "";
  const variantId = request.nextUrl.searchParams.get("variantId") || "";
  const draftId = request.nextUrl.searchParams.get("draftId") || undefined;
  const reuseFromDraftId = request.nextUrl.searchParams.get("reuseFromDraftId") || undefined;
  const includeDesignData = request.nextUrl.searchParams.get("response") !== "summary";
  if (!productId || !variantId || productId.length > 120 || variantId.length > 120) return error("Choose a product and specification.");
  if (draftId && !/^cd_[a-f0-9-]{36}$/.test(draftId)) return error("Invalid design draft.");
  if (reuseFromDraftId && !/^cd_[a-f0-9-]{36}$/.test(reuseFromDraftId)) return error("Invalid design to reuse.");
  const owners = customizationOwners(request);
  if (!owners.length) return json({ previewUrl: null });
  const context = draftId ? (await customizationContextForOwnedDraft(owners, draftId, productId, variantId))?.context
    : await customizationContext(productId, variantId);
  if (!context) return json({ previewUrl: null });
  const candidates = owners
    .map((owner) => currentPreviewForProduct(owner, context, draftId, includeDesignData)).filter((item) => item !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  if (candidates[0]) return json(candidates[0]);
  const reusable = !draftId ? reusableDraftForProduct(owners, context, reuseFromDraftId) : null;
  return json(reusable ? { reusableDraftId: reusable.id, previewUrl: null } : { previewUrl: null });
}
