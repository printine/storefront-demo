import { easyAssetPath, easyCustomizationProduct } from "@/lib/server/easy-customization-context";
import { printineRequest } from "@/lib/server/printine";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ productId: string; path: string[] }> }) {
  try {
    const { productId, path } = await context.params;
    const product = easyCustomizationProduct(productId);
    const upstream = await printineRequest(easyAssetPath(product, path, new URL(request.url).searchParams.get("revision") || ""));
    const mime = upstream.headers.get("content-type")?.split(";")[0]?.toLowerCase();
    if (!mime || !["image/png", "image/jpeg", "image/webp", "image/svg+xml", "font/woff", "font/woff2", "font/ttf", "font/otf"].includes(mime))
      return new Response(null, { status: 502 });
    return new Response(upstream.body, { headers: { "content-type": mime, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff",
      ...(mime === "image/svg+xml" ? { "content-security-policy": "sandbox" } : {}) } });
  } catch { return new Response(null, { status: 404 }); }
}
