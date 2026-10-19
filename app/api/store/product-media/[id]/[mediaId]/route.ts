import { withProductSourceReads } from "@/lib/server/product-source-reads";
import { availablePublishedProduct, getProduct } from "@/lib/server/products";
import { emptyProductMedia, proxyProductMedia, proxyPublishedDesignerView } from "@/lib/server/product-media";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string; mediaId: string }> }) {
  return withProductSourceReads(async () => {
    const { id, mediaId } = await context.params;
    if (mediaId.startsWith("view:")) {
      const candidate = getProduct(id);
      if (candidate?.sourceKind === "design_product") {
        try { return await proxyPublishedDesignerView(request, candidate, mediaId); } catch { return emptyProductMedia(404); }
      }
    }
    const product = await availablePublishedProduct(id);
    if (!product) return emptyProductMedia(404);
    try { return await proxyProductMedia(request, product, mediaId); } catch { return emptyProductMedia(404); }
  });
}
