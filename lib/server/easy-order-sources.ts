import { PrintineApiError } from "./printine";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export type FrozenEasyAsset = { source: string; id: string; mime: string; role: "artwork" | "image" };
export type EasyAssetIdentity = { productId: string; workId: string; workRevision: number };
export const easyUploadedImageId = (source: string) => /^\/api\/store\/customization-images\/([a-f0-9-]{36})$/.exec(source)?.[1];
const invalid = () => new PrintineApiError("The saved Easy Customize artwork source is invalid. Add the design again.", 409);

/** Accept only the store's canonical approved-work path, never a shopper-supplied host. */
export function frozenEasyAssetPath(source: string, identity: EasyAssetIdentity) {
  const prefix = `/api/store/easy-customization-assets/${encodeURIComponent(identity.productId)}/`;
  if (!source.startsWith(prefix) || source.includes("#")) throw invalid();
  let url: URL, path: string[];
  try {
    url = new URL(source, "https://frozen.invalid");
    path = url.pathname.slice(prefix.length).split("/").map(decodeURIComponent);
  } catch { throw invalid(); }
  if (!url.pathname.startsWith(prefix) || url.search !== `?revision=${identity.workRevision}` ||
    path.length < 1 || path.length > 4 || path.some(part => !part || part === "." || part === ".." || part.length > 200 || /[\\/\x00-\x1f]/.test(part)) ||
    source !== prefix + path.map(encodeURIComponent).join("/") + url.search) throw invalid();
  return `/v1/design-products/${encodeURIComponent(identity.workId)}/customization-assets/${path.map(encodeURIComponent).join("/")}?revision=${identity.workRevision}`;
}

/** Traverse actual Fabric objects, including nested groups and background images. */
export function frozenEasyImageSources(reference: Row, identity: EasyAssetIdentity) {
  if (!record(reference.design_data)) throw invalid();
  const sources = new Set<string>();
  function visit(value: unknown, depth = 0): void {
    if (depth > 128) throw invalid();
    if (Array.isArray(value)) { value.forEach(child => visit(child, depth + 1)); return; }
    if (!record(value)) return;
    if (String(value.type).toLowerCase() === "image") {
      const source = value.originSrc || value.src;
      if (typeof source !== "string") throw invalid();
      if (!easyUploadedImageId(source)) frozenEasyAssetPath(source, identity);
      sources.add(source);
      if (sources.size > 30) throw new PrintineApiError("The order item exceeds the 30-artwork limit.", 413);
    }
    if (Array.isArray(value.objects)) visit(value.objects, depth + 1);
    if (value.backgroundImage) visit(value.backgroundImage, depth + 1);
  }
  for (const layout of Object.values(reference.design_data)) {
    if (!record(layout) || !Array.isArray(layout.objects)) throw invalid();
    visit(layout);
  }
  return [...sources].sort();
}

/** This allowlist comes exclusively from the approved context when the cart design is saved. */
export function freezeEasyApprovedAssets(reference: Row, assets: unknown, identity: EasyAssetIdentity): FrozenEasyAsset[] {
  if (!Array.isArray(assets)) throw invalid();
  return frozenEasyImageSources(reference, identity).filter(source => !easyUploadedImageId(source)).map(source => {
    const asset = assets.find(item => record(item) && item.url === source);
    if (!record(asset) || typeof asset.id !== "string" || !asset.id || asset.id.length > 512 || /[\x00-\x1f]/.test(asset.id) ||
      !["image/png", "image/jpeg", "image/webp"].includes(String(asset.mime)) || !["artwork", "image"].includes(String(asset.role))) throw invalid();
    return { source, id: asset.id, mime: String(asset.mime), role: asset.role as FrozenEasyAsset["role"] };
  });
}

export function savedEasyApprovedAssets(reference: Row, identity: EasyAssetIdentity): FrozenEasyAsset[] | null {
  if (reference._easy_assets === undefined) return null; // Older carts are verified against their fixed revision in the background.
  if (!Array.isArray(reference._easy_assets) || reference._easy_assets.length > 30) throw invalid();
  const assets = reference._easy_assets;
  if (assets.some(asset => !record(asset) || typeof asset.source !== "string") ||
    new Set(assets.map(asset => (asset as Row).source)).size !== assets.length) throw invalid();
  const frozen = freezeEasyApprovedAssets(reference, assets.map(asset => ({ ...(asset as Row), url: (asset as Row).source })), identity);
  if (frozen.length !== assets.length) throw invalid();
  return frozen;
}
