import type { NextRequest } from "next/server";
import { customizationBasePlate, customizationContext, customizationPreviewViews, customizationProductInfo } from "@/lib/server/customization";
import { error, json } from "@/lib/server/http";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const productId = request.nextUrl.searchParams.get("productId") || "";
  const variantId = request.nextUrl.searchParams.get("variantId") || "";
  if (!productId || !variantId || productId.length > 120 || variantId.length > 120) return error("Choose a product and specification.");
  const context = await customizationContext(productId, variantId);
  if (!context) return error("This Model version or specification is unavailable.", 409);
  const basePlate = customizationBasePlate(context);
  return json({ modelId: context.manifest.id, basePlate, previewViews: customizationPreviewViews(context, basePlate), productInfo: customizationProductInfo(context) });
}
