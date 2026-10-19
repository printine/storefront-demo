import { withProductSourceReads } from "@/lib/server/product-source-reads";
import { availablePublishedProduct } from "@/lib/server/products";
import { emptyProductMedia, proxyProductCover } from "@/lib/server/product-media";

export const runtime = "nodejs";

export async function GET(request: Request, context: RouteContext<"/api/store/printine-images/[id]">) {
  return withProductSourceReads(async () => {
    const { id } = await context.params;
    const product = await availablePublishedProduct(id);
    if (!product || product.sourceKind === "manual" || product.sourceImageHidden) return emptyProductMedia(404);
    try { return await proxyProductCover(request, product); } catch { return emptyProductMedia(404); }
  });
}
