export type ProductMediaItem = { id: string; type: "image" | "video"; url: string; name: string; role?: string; mime?: string };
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
export function sourceMedia(source: unknown, productId: string, preview = false): ProductMediaItem[] {
  const data = source && typeof source === "object" ? source as { media?: unknown } : {};
  if (!Array.isArray(data.media)) return [];
  const seen = new Set<string>();
  return data.media.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9._~:-]{1,200}$/.test(item.id) || seen.has(item.id) ||
      (item.type !== "image" && item.type !== "video")) return [];
    seen.add(item.id);
    return [{ id: `source:${item.id}`, type: item.type, name: typeof item.name === "string" ? item.name : "Printine media",
      role: typeof item.role === "string" ? item.role : undefined, mime: typeof item.mime === "string" ? item.mime : undefined,
      url: `/api/${preview ? "admin" : "store"}/product-media/${encodeURIComponent(productId)}/${encodeURIComponent(item.id)}` }];
  });
}

export function mergeProductMedia(uploads: ProductMediaItem[], source: ProductMediaItem[], preferences: MediaPreferences = { order: [], hidden: [] }, sourceHidden = false) {
  const rank = new Map(preferences.order.map((id, index) => [id, index]));
  const hidden = new Set(preferences.hidden);
  const seen = new Set<string>();
  return [...uploads, ...(sourceHidden ? [] : source)].filter((item) => {
    if (hidden.has(item.id) || seen.has(item.id)) return false;
    seen.add(item.id); return true;
  }).map((item, index) => ({ item, index })).sort((a, b) =>
    (rank.get(a.item.id) ?? preferences.order.length + a.index) - (rank.get(b.item.id) ?? preferences.order.length + b.index))
    .map(({ item }) => item);
}

export function uploadedMedia(ids: string[], urls: string[], title: string, altTexts: string[] = []): ProductMediaItem[] {
  return ids.map((id, index) => ({ id: `upload:${id}`, type: "image", url: urls[index]!, name: altTexts[index] || `${title} · image ${index + 1}` }));
}
