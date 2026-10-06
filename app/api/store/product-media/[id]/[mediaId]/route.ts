import { availablePublishedProducts } from "@/lib/server/products";
import { proxyProductMedia } from "@/lib/server/product-media";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string; mediaId: string }> }) {
  const { id, mediaId } = await context.params;
  const product = (await availablePublishedProducts()).find((item) => item.id === id);
  if (!product) return new Response(null, { status: 404 });
  try { return await proxyProductMedia(request, product, mediaId); } catch { return new Response(null, { status: 404 }); }
}
