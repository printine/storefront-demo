import { withProductSourceReads } from "@/lib/server/product-source-reads";
import { availablePublishedProduct } from "@/lib/server/products";
import { emptyProductMedia, proxyProductMedia } from "@/lib/server/product-media";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string; mediaId: string }> }) {
  return withProductSourceReads(async () => {
    const { id, mediaId } = await context.params;
    const product = await availablePublishedProduct(id);
    if (!product) return emptyProductMedia(404);
    try { return await proxyProductMedia(request, product, mediaId); } catch { return emptyProductMedia(404); }
  });
}
