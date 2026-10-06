import type { StoreProduct } from "./products";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { mergeProductMedia, sourceMediaForProduct, type ProductMediaItem } from "../product-media";

export const emptyProductMedia = (status: number) => new Response(null, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

export async function productSourceMedia(product: StoreProduct, preview = false): Promise<ProductMediaItem[]> {
  if (product.sourceKind === "manual" || !product.sourceId) return [];
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment)
    throw new PrintineApiError("Reconnect this product's Printine App and environment to load its gallery.", 409);
  const kind = product.sourceKind === "model" ? "models" : "design-products";
  const data = await (await printineRequest(`/v1/${kind}/${encodeURIComponent(product.sourceId)}`)).json() as { id?: string; publishedVersion?: number; revision?: number; media?: unknown };
  if (data.id !== product.sourceId) throw new PrintineApiError("Printine returned a gallery for an unexpected product.", 502);
  if ((product.sourceKind === "model" ? data.publishedVersion : data.revision) !== product.sourceVersion)
    throw new PrintineApiError("The Printine publication changed. Synchronize this product's source version before refreshing its gallery.", 409);
  return sourceMediaForProduct(data, product, preview);
}

export async function proxyProductMedia(request: Request, product: StoreProduct, mediaId: string, preview = false) {
  const items = await productSourceMedia(product, preview);
  const item = items.find((entry) => entry.id === `source:${mediaId}`);
  if (!item || !preview && (product.sourceImageHidden || product.mediaPreferences?.hidden.includes(item.id))) return emptyProductMedia(404);
  const kind = product.sourceKind === "model" ? "models" : "design-products";
  const path = item.version === undefined ? `/v1/${kind}/${encodeURIComponent(product.sourceId!)}/${product.sourceKind === "model" ? "cover" : "preview"}` :
    `/v1/${kind}/${encodeURIComponent(product.sourceId!)}/media/${encodeURIComponent(mediaId)}?version=${item.version}`;
  const range = request.headers.get("range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return emptyProductMedia(416);
  const upstream = await printineRequest(path, { headers: range ? { Range: range } : undefined }, [416]);
  const mime = upstream.headers.get("content-type")?.split(";")[0];
  const allowedMimes = item.type === "video" ? ["video/mp4", "video/webm"] : product.sourceKind === "design_product" ? ["image/webp"] : ["image/png", "image/jpeg", "image/webp"];
  if (upstream.status !== 416 && (!allowedMimes.includes(mime ?? "") || item.mime && mime !== item.mime)) return emptyProductMedia(502);
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name); if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

export async function proxyProductCover(request: Request, product: StoreProduct) {
  const items = await productSourceMedia(product);
  const cover = mergeProductMedia([], items, product.mediaPreferences, product.sourceImageHidden).find(item => item.type === "image");
  return cover ? proxyProductMedia(request, product, cover.id.slice("source:".length)) : emptyProductMedia(404);
}
