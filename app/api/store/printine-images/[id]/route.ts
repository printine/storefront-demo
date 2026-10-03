import { printineRequest } from "@/lib/server/printine";
import { availablePublishedProducts } from "@/lib/server/products";

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext<"/api/store/printine-images/[id]">) {
  const { id } = await context.params;
  const product = (await availablePublishedProducts()).find((item) => item.id === id);
  if (!product || product.sourceKind === "manual" || product.sourceImageHidden) return new Response(null, { status: 404 });
  const path = product.sourceKind === "model" ? `/v1/models/${encodeURIComponent(product.sourceId!)}/cover` : `/v1/design-products/${encodeURIComponent(product.sourceId!)}/preview`;
  try {
    const upstream = await printineRequest(path);
    const contentType = upstream.headers.get("content-type") || "image/webp";
    if (!/^image\/(webp|png|jpeg)$/.test(contentType)) return new Response(null, { status: 502 });
    return new Response(upstream.body, { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch { return new Response(null, { status: 404 }); }
}
