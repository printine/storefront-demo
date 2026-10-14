import { customizationContext, manifestAsset } from "@/lib/server/customization";
import { printineRequest } from "@/lib/server/printine";

export const runtime = "nodejs";

export async function GET(request: Request, context: RouteContext<"/api/store/customization-model-assets/[productId]/[assetId]/[filename]">) {
  const { productId, assetId, filename } = await context.params;
  const query = new URL(request.url).searchParams;
  const variantId = query.get("variant") || "";
  const version = query.has("version") ? Number(query.get("version")) : undefined;
  const selection = await customizationContext(productId, variantId, false, version);
  if (!selection || !manifestAsset(selection, assetId, filename)) return new Response(null, { status: 404 });
  try {
    const { product, manifest } = selection;
    const path = `/v1/models/${encodeURIComponent(product.sourceId!)}/assets/${encodeURIComponent(assetId)}/${encodeURIComponent(filename)}?version=${manifest.version}`;
    const upstream = await printineRequest(path);
    const mime = upstream.headers.get("content-type")?.split(";")[0]?.toLowerCase();
    if (!mime || !["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(mime)) return new Response(null, { status: 502 });
    return new Response(upstream.body, { headers: {
      "Content-Type": mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...(mime === "image/svg+xml" ? { "Content-Security-Policy": "sandbox" } : {}),
    } });
  } catch {
    return new Response(null, { status: 502 });
  }
}
