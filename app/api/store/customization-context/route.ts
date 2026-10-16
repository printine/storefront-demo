import type { NextRequest } from "next/server";
import { customizationBasePlate, customizationContext, customizationPreviewViews, customizationProductInfo } from "@/lib/server/customization";
import { error, json } from "@/lib/server/http";
import { getProduct } from "@/lib/server/products";
import { easyCustomizationContext } from "@/lib/server/easy-customization-context";
import { PrintineApiError } from "@/lib/server/printine";
import { customizationContextForOwnedDraft, customizationOwners } from "@/lib/server/customization-drafts";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const productId = request.nextUrl.searchParams.get("productId") || "";
  const variantId = request.nextUrl.searchParams.get("variantId") || "";
  if (!productId || !variantId || productId.length > 120 || variantId.length > 120) return error("Choose a product and specification.");
  if (getProduct(productId)?.customizationMode === "easy_customize") {
    try { return json(await easyCustomizationContext(productId, variantId, request.nextUrl.searchParams.get("modelVariantId") ?? undefined)); }
    catch (cause) { return error(cause instanceof PrintineApiError ? cause.message : "Could not load the approved customization template.", cause instanceof PrintineApiError ? cause.status : 502); }
  }
  try {
    const draftId = request.nextUrl.searchParams.get("draftId");
    const context = draftId ? (await customizationContextForOwnedDraft(customizationOwners(request), draftId, productId, variantId))?.context
      : await customizationContext(productId, variantId);
    if (!context) return error("This Model version or specification is unavailable.", 409);
    const basePlate = customizationBasePlate(context);
    return json({ modelId: context.manifest.id, basePlate, previewViews: customizationPreviewViews(context, basePlate), productInfo: customizationProductInfo(context) });
  } catch (cause) {
    return error(cause instanceof PrintineApiError ? cause.message : "Could not load the customization template.", cause instanceof PrintineApiError ? cause.status : 502);
  }
}
