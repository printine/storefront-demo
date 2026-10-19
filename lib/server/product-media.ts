import { productSourceJson } from "./product-source-reads";
import { getProduct, type StoreProduct } from "./products";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { mergeProductMedia, sourceMediaForProduct, uploadedMedia, type ProductMediaItem } from "../product-media";
import { getDb } from "./db";

export const emptyProductMedia = (status: number) => new Response(null, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

export async function productSourceMedia(product: StoreProduct, preview = false, version?: number): Promise<ProductMediaItem[]> {
  if (product.sourceKind === "manual" || !product.sourceId) return [];
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment)
    throw new PrintineApiError("Reconnect this product's Printine App and environment to load its gallery.", 409);
  const kind = product.sourceKind === "model" ? "models" : "design-products";
  let data = await productSourceJson<{ id?: string; publishedVersion?: number; revision?: number; media?: unknown }>(`/v1/${kind}/${encodeURIComponent(product.sourceId)}`);
  if (data.id !== product.sourceId) throw new PrintineApiError("Printine returned a gallery for an unexpected product.", 502);
  if (product.sourceKind === "model") {
    if (!Number.isSafeInteger(data.publishedVersion) || Number(data.publishedVersion) < 1) throw new PrintineApiError("Published Model gallery is unavailable.", 502);
    if (version !== undefined) {
      if (!Number.isSafeInteger(version) || version < 1 || version > Number(data.publishedVersion)) throw new PrintineApiError("Published media version not found.", 404);
      if (version !== data.publishedVersion) {
        const snapshot = await productSourceJson<{ id?: string; version?: number; media?: unknown }>(`/v1/models/${encodeURIComponent(product.sourceId)}/manifest?version=${version}`);
        if (snapshot.id !== product.sourceId || snapshot.version !== version || !Array.isArray(snapshot.media)) throw new PrintineApiError("Published media snapshot unavailable.", 404);
        data = { id: snapshot.id, publishedVersion: version, media: snapshot.media.map(item => ({ ...item, version })) };
      }
    }
    return sourceMediaForProduct(data, { ...product, sourceVersion: data.publishedVersion! }, preview);
  }
  if (data.revision !== product.sourceVersion)
    throw new PrintineApiError("The Printine publication changed. Synchronize this product's source version before refreshing its gallery.", 409);
  return sourceMediaForProduct(data, product, preview);
}

export async function proxyProductMedia(request: Request, product: StoreProduct, mediaId: string, preview = false, resolvedItems?: ProductMediaItem[]) {
  const query = new URL(request.url).searchParams;
  const items = resolvedItems ?? await productSourceMedia(product, preview, query.has("version") ? Number(query.get("version")) : undefined);
  const item = items.find((entry) => entry.id === `source:${mediaId}`);
  if (!item || !preview && (product.sourceImageHidden || product.mediaPreferences?.hidden.includes(item.id))) return emptyProductMedia(404);
  return proxyMediaBytes(request, product, mediaId, item);
}

function visibleDesignerView(product: StoreProduct, mediaId: string) {
  const connection = connectionStatus();
  return product.status === "published" && product.sourceKind === "design_product" &&
    typeof product.sourceId === "string" && /^[a-zA-Z0-9._~:-]{1,160}$/.test(product.sourceId) &&
    Number.isSafeInteger(product.sourceVersion) && Number(product.sourceVersion) > 0 &&
    /^view:[a-zA-Z0-9._~:-]{1,195}$/.test(mediaId) &&
    !product.sourceImageHidden && !product.mediaPreferences?.hidden.includes(`source:${mediaId}`) &&
    connection.connected && !!product.sourceAppId && !!product.sourceEnvironment &&
    connection.appId === product.sourceAppId && connection.environment === product.sourceEnvironment;
}

/** Designer's bytes endpoint live-checks publication, revision, App access and view ownership.
 * The published revision freezes its mode; imports/resync save that mode with the revision.
 * Covers, Model media and admin previews still resolve their gallery through proxyProductMedia.
 */
export async function proxyPublishedDesignerView(request: Request, product: StoreProduct, mediaId: string) {
  const versions = new URL(request.url).searchParams.getAll("version");
  if (!visibleDesignerView(product, mediaId) || versions.length > 1 ||
    versions.length === 1 && versions[0] !== String(product.sourceVersion)) return emptyProductMedia(404);
  // The local binding supplies the revision; never trust a browser-supplied version.
  const response = await proxyMediaBytes(request, product, mediaId, {
    id: `source:${mediaId}`, type: "image", mime: "image/webp", version: product.sourceVersion!, url: "", name: "Printine view",
  });
  const current = getProduct(product.id);
  const identity = ["id", "sourceKind", "sourceId", "sourceVersion", "sourceModelId", "sourceAppId", "sourceEnvironment", "customizationMode"] as const;
  if (!current || !visibleDesignerView(current, mediaId) || identity.some(key => current[key] !== product[key])) {
    void response.body?.cancel().catch(() => {});
    return emptyProductMedia(404);
  }
  return response;
}

async function proxyMediaBytes(request: Request, product: StoreProduct, mediaId: string, item: ProductMediaItem) {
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
  const reusable = new URL(request.url).searchParams.has("version") ? undefined : items;
  return cover ? proxyProductMedia(request, product, cover.id.slice("source:".length), false, reusable) : emptyProductMedia(404);
}

/** Admin covers also work for drafts and use the merchant's saved media ordering. */
export async function proxyAdminProductCover(request: Request, product: StoreProduct) {
  const uploads = uploadedMedia(product.imageIds, product.imageUrls, product.title);
  const preferences = product.mediaPreferences ?? { order: [], hidden: [] };
  const visibleUploads = mergeProductMedia(uploads, [], preferences);
  const firstUpload = visibleUploads[0];
  const uploadRank = firstUpload ? preferences.order.indexOf(firstUpload.id) : -1;
  const sourceBeforeUpload = preferences.order.some((id, index) => id.startsWith("source:") && !id.startsWith("source:video:") &&
    !preferences.hidden.includes(id) && (uploadRank < 0 || index < uploadRank));
  // Most merchant-uploaded covers can be served without any catalog network request.
  const needsSource = product.sourceKind !== "manual" && !product.sourceImageHidden && (!firstUpload || sourceBeforeUpload);
  let source: ProductMediaItem[] = [];
  if (needsSource) {
    try { source = await productSourceMedia(product, true); }
    catch { if (!firstUpload) return emptyProductMedia(404); }
  }
  const cover = mergeProductMedia(uploads, source, preferences, product.sourceImageHidden).find(item => item.type === "image");
  if (!cover) return emptyProductMedia(404);
  if (cover.id.startsWith("source:")) return proxyProductMedia(request, product, cover.id.slice(7), true);
  const row = getDb().prepare("SELECT mime_type, bytes FROM catalog_images WHERE id = ?").get(cover.id.slice(7)) as { mime_type: string; bytes: Uint8Array } | undefined;
  if (!row) return emptyProductMedia(404);
  return new Response(new Uint8Array(row.bytes), { headers: {
    "Content-Type": row.mime_type, "Content-Length": String(row.bytes.byteLength),
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
