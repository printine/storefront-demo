import type { NextRequest } from "next/server";
import { customizationOwners } from "@/lib/server/customization-drafts";
import { currentPreviewForProduct } from "@/lib/server/customization-previews";
import { customizationContext } from "@/lib/server/customization";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const productId = request.nextUrl.searchParams.get("productId") || "";
  const variantId = request.nextUrl.searchParams.get("variantId") || "";
  const draftId = request.nextUrl.searchParams.get("draftId") || undefined;
  if (!productId || !variantId || productId.length > 120 || variantId.length > 120) return error("Choose a product and specification.");
  if (draftId && !/^cd_[a-f0-9-]{36}$/.test(draftId)) return error("Invalid design draft.");
  const owners = customizationOwners(request);
  if (!owners.length) return json({ previewUrl: null });
  const context = await customizationContext(productId, variantId);
  if (!context) return json({ previewUrl: null });
  const candidates = owners
    .map((owner) => currentPreviewForProduct(owner, context, draftId)).filter((item) => item !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return json(candidates[0] || { previewUrl: null });
}
