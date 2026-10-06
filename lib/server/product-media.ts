import type { StoreProduct } from "./products";
import { connectionStatus, printineRequest } from "./printine";
import { sourceMedia, type ProductMediaItem } from "../product-media";

export async function productSourceMedia(product: StoreProduct, preview = false): Promise<ProductMediaItem[]> {
  if (product.sourceKind === "manual" || !product.sourceId) return [];
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment) return [];
  const kind = product.sourceKind === "model" ? "models" : "design-products";
  const data = await (await printineRequest(`/v1/${kind}/${encodeURIComponent(product.sourceId)}`)).json() as { publishedVersion?: number; revision?: number; media?: unknown };
  if ((product.sourceKind === "model" ? data.publishedVersion : data.revision) !== product.sourceVersion) return [];
  return sourceMedia(data, product.id, preview);
}

export async function proxyProductMedia(request: Request, product: StoreProduct, mediaId: string, preview = false) {
  const items = await productSourceMedia(product, preview);
  const item = items.find((entry) => entry.id === `source:${mediaId}`);
  if (!item || !preview && (product.sourceImageHidden || product.mediaPreferences?.hidden.includes(item.id))) return new Response(null, { status: 404 });
  const kind = product.sourceKind === "model" ? "models" : "design-products";
  const path = `/v1/${kind}/${encodeURIComponent(product.sourceId!)}/media/${encodeURIComponent(mediaId)}?version=${product.sourceVersion}`;
  const range = request.headers.get("range");
  if (range && !/^bytes=\d*-\d*$/.test(range)) return new Response(null, { status: 416 });
  const upstream = await printineRequest(path, { headers: range ? { Range: range } : undefined }, [416]);
  const mime = upstream.headers.get("content-type")?.split(";")[0];
  if (upstream.status !== 416 && !(item.type === "video" ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg", "image/webp"]).includes(mime ?? "")) return new Response(null, { status: 502 });
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name); if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
