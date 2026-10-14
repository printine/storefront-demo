export type ProductMediaItem = { id: string; type: "image" | "video"; url: string; name: string; role?: string; mime?: string; version?: number; viewId?: string };
type MediaScope = { kind: "model" | "design_product"; version: number };
type MediaProduct = { id: string; sourceId: string | null; sourceKind: "model" | "design_product" | "manual"; sourceVersion: number | null };
export type MediaPreferences = { order: string[]; hidden: string[] };
const mediaKey = /^(source|upload):[a-zA-Z0-9._~:-]{1,200}$/;
export function parseMediaPreferences(input: unknown): MediaPreferences {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid media preferences.");
  const value = input as Record<string, unknown>;
  const ids = (items: unknown) => {
    if (!Array.isArray(items) || items.length > 200 || items.some((id) => typeof id !== "string" || !mediaKey.test(id)) || new Set(items).size !== items.length) throw new Error("Invalid media preferences.");
    return items as string[];
  };
  return { order: ids(value.order), hidden: ids(value.hidden) };
}

/** Media URLs are always derived by our server, never fetched from arbitrary upstream URLs. */
export function sourceMedia(source: unknown, productId: string, preview = false, scope?: MediaScope): ProductMediaItem[] {
  const data = source && typeof source === "object" ? source as { media?: unknown } : {};
  if (!Array.isArray(data.media)) return [];
  const seen = new Set<string>();
  return data.media.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9._~:-]{1,200}$/.test(item.id) || seen.has(item.id) ||
      (item.type !== "image" && item.type !== "video") || !Number.isSafeInteger(item.version) || Number(item.version) < 1 ||
      scope && item.version !== scope.version) return [];
    const allowedMimes = item.type === "video" ? ["video/mp4", "video/webm"] : scope?.kind === "design_product" ? ["image/webp"] : ["image/png", "image/jpeg", "image/webp"];
    const allowedRoles = item.type === "video" ? ["video"] : scope?.kind === "design_product" ? ["cover", "view"] : ["cover", "view", "gallery"];
    if (!allowedMimes.includes(String(item.mime)) || !allowedRoles.includes(String(item.role)) || scope?.kind === "design_product" && item.type !== "image") return [];
    seen.add(item.id);
    return [{ id: `source:${item.id}`, type: item.type, name: typeof item.name === "string" ? item.name : "Printine media",
      role: String(item.role), mime: String(item.mime), version: Number(item.version),
      ...(typeof item.viewId === "string" && item.viewId.length > 0 && item.viewId.length <= 200 ? { viewId: item.viewId } : {}),
      url: `/api/${preview ? "admin" : "store"}/product-media/${encodeURIComponent(productId)}/${encodeURIComponent(item.id)}` }];
  });
}

/** Model galleries follow the published catalog; approved designer artwork remains revision-bound. */
export function sourceMediaForProduct(source: unknown, product: MediaProduct, preview = false): ProductMediaItem[] {
  if (product.sourceKind === "manual" || !product.sourceVersion) return [];
  const data = source && typeof source === "object" ? source as { id?: string; media?: unknown; publishedVersion?: number; revision?: number } : {};
  if (data.id !== product.sourceId) return [];
  const version = product.sourceKind === "model" ? data.publishedVersion : data.revision;
  if (!Number.isSafeInteger(version) || Number(version) < 1 ||
    (product.sourceKind === "model" ? Number(version) < product.sourceVersion : version !== product.sourceVersion)) return [];
  const gallery = sourceMedia(data, product.id, preview, { kind: product.sourceKind, version: version! })
    .map(item => product.sourceKind === "model" ? { ...item, url: `${item.url}?version=${item.version}` } : item);
  if (gallery.length || data.media !== undefined && !(Array.isArray(data.media) && !data.media.length)) return gallery;
  return [{ id: "source:cover", type: "image", role: "cover", name: "Printine cover", url: `/api/${preview ? "admin" : "store"}/product-media/${encodeURIComponent(product.id)}/cover` }];
}

export function mergeProductMedia(uploads: ProductMediaItem[], source: ProductMediaItem[], preferences: MediaPreferences = { order: [], hidden: [] }, sourceHidden = false) {
  const rank = new Map(preferences.order.map((id, index) => [id, index]));
  const hidden = new Set(preferences.hidden);
  const seen = new Set<string>();
  const merged = [...uploads, ...(sourceHidden ? [] : source)].filter((item) => {
    if (hidden.has(item.id) || seen.has(item.id)) return false;
    seen.add(item.id); return true;
  }).map((item, index) => ({ item, index })).sort((a, b) =>
    (rank.get(a.item.id) ?? preferences.order.length + a.index) - (rank.get(b.item.id) ?? preferences.order.length + b.index))
    .map(({ item }) => item);
  // Product covers are images even if a video was moved to the front of the saved order.
  const cover = merged.findIndex(item => item.type === "image");
  if (cover > 0) merged.unshift(...merged.splice(cover, 1));
  return merged;
}

export function uploadedMedia(ids: string[], urls: string[], title: string, altTexts: string[] = []): ProductMediaItem[] {
  return ids.map((id, index) => ({ id: `upload:${id}`, type: "image", url: urls[index]!, name: altTexts[index] || `${title} · image ${index + 1}` }));
}
