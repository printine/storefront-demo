import { cartTemplateCache } from "./easy-template-cache";
import { customizationBasePlate, customizationPreviewViews, customizationProductInfo, type CustomizationContext } from "./customization";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { getProduct, type StoreProduct } from "./products";
import { MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import type { EasyPreviewContext } from "../easy-preview";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const resourceKeys = new Set(["src", "originSrc", "fullSizeSrc", "fontPath", "url", "thumbnailUrl", "maskUrl", "editorUrl", "sourceUrl", "assetUrl", "glbUrl", "envUrl"]);
const textKeys = new Set(["text", "label", "name", "title"]);
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(record) : [];
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
function publicModel(value: Row) {
  return { id: value.id, frozenVersion: value.frozenVersion, name: typeof value.name === "string" ? value.name : "",
    specifications: rows(value.specifications).filter(item => typeof item.name === "string").map(item => ({ name: item.name, values: strings(item.values) })),
    variants: rows(value.variants).filter(item => typeof item.id === "string").map(item => ({ id: item.id, name: typeof item.name === "string" ? item.name : item.id,
      optionValues: record(item.optionValues) ? Object.fromEntries(Object.entries(item.optionValues).filter(([, value]) => typeof value === "string")) : {},
      packaging: record(item.packaging) ? Object.fromEntries(["lengthCm", "widthCm", "heightCm", "weightGrams", "volumeCm3"].map(key => [key, amount((item.packaging as Row)[key])])) : null })),
    attributes: rows(value.attributes).filter(item => typeof item.code === "string" && typeof item.label === "string" &&
      (["string", "number", "boolean"].includes(typeof item.value) || Array.isArray(item.value))).map(item => ({ code: item.code, label: item.label, unit: typeof item.unit === "string" ? item.unit : null,
      value: Array.isArray(item.value) ? strings(item.value) : item.value })),
    material: typeof value.material === "string" ? value.material : "", productionProcess: typeof value.productionProcess === "string" ? value.productionProcess : "",
    productionDaysMin: amount(value.productionDaysMin), productionDaysMax: amount(value.productionDaysMax) };
}

export function easyCustomizationProduct(productId: string): StoreProduct {
  const product = getProduct(productId);
  if (!product || product.status !== "published" || product.sourceKind !== "design_product" ||
    product.customizationMode !== "easy_customize" || !product.sourceId || !product.sourceVersion || !product.sourceModelId ||
    !product.variants.some(item => item.status === "active" && item.priceCents !== null))
    throw new PrintineApiError("This Easy Customize product is unavailable.", 404);
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment)
    throw new PrintineApiError("This product's Printine connection is unavailable.", 409);
  return product;
}

/** Only approved-work resources may cross the shop proxy; never arbitrary URLs. */
export function easyAssetPath(product: StoreProduct, path: string[], revision: string): string {
  if (revision !== String(product.sourceVersion) || path.length < 1 || path.length > 4 ||
    path.some(part => !part || part === "." || part === ".." || part.length > 200 || /[\\/\x00-\x1f]/.test(part)))
    throw new PrintineApiError("Approved design resource not found.", 404);
  return `/v1/design-products/${encodeURIComponent(product.sourceId!)}/customization-assets/${path.map(encodeURIComponent).join("/")}?revision=${product.sourceVersion}`;
}

function resourceUrl(product: StoreProduct, value: string): string {
  const prefix = `/v1/design-products/${encodeURIComponent(product.sourceId!)}/customization-assets/`;
  if (!value.startsWith(prefix)) throw new PrintineApiError("The approved template contains an unsupported resource.", 409);
  const url = new URL(value, "https://approved.invalid");
  if (url.origin !== "https://approved.invalid" || url.hash || url.searchParams.get("revision") !== String(product.sourceVersion) ||
    [...url.searchParams.keys()].some(key => key !== "revision")) throw new PrintineApiError("The approved resource revision does not match.", 409);
  const path = url.pathname.slice(prefix.length).split("/").map(part => decodeURIComponent(part));
  easyAssetPath(product, path, String(product.sourceVersion));
  return `/api/store/easy-customization-assets/${encodeURIComponent(product.id)}/${path.map(encodeURIComponent).join("/")}?revision=${product.sourceVersion}`;
}

function localizeResources(product: StoreProduct, value: unknown, depth = 0): void {
  if (depth > 128) throw new PrintineApiError("The approved template nesting is invalid.", 409);
  if (Array.isArray(value)) { for (const child of value) localizeResources(product, child, depth + 1); return; }
  if (!record(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "object" && typeof child === "string" && child.trim().startsWith("{")) {
      const state: unknown = JSON.parse(child);
      localizeResources(product, state, depth + 1);
      value[key] = JSON.stringify(state);
    } else if (typeof child === "string" && child && (resourceKeys.has(key) ||
      !textKeys.has(key) && child.startsWith(`/v1/design-products/${encodeURIComponent(product.sourceId!)}/customization-assets/`))) value[key] = resourceUrl(product, child);
    else if (typeof child === "object") localizeResources(product, child, depth + 1);
  }
}

async function boundedContext(response: Response): Promise<Row> {
  if (!response.body) throw new PrintineApiError("The approved template is unavailable.", 502);
  let length = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) {
    length += chunk.length;
    if (length > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The approved editor context exceeds 32 MB.", 413);
    controller.enqueue(chunk);
  } }));
  const value: unknown = await new Response(body).json();
  if (!record(value)) throw new PrintineApiError("Invalid approved editor context.", 502);
  return value;
}

/** Read-only POD handoff. A local store SKU is not an invented model-variant binding. */
export async function easyCustomizationContext(productId: string, variantId: string, modelVariantSelection?: string | Promise<string | undefined>, options: { reuseTemplateForCart?: boolean } = {}) {
  // Metadata may fail before the independent template request finishes. Observe
  // that rejection immediately, including when local product validation fails.
  const selection = Promise.resolve(modelVariantSelection).then(
    id => ({ ok: true as const, id }), cause => ({ ok: false as const, cause }),
  );
  const product = easyCustomizationProduct(productId);
  const variant = product.variants.find(item => item.id === variantId && item.status === "active" && item.priceCents !== null);
  if (!variant || variant.priceCents === null) throw new PrintineApiError("Choose an available store specification.", 409);
  const templateCache = cartTemplateCache(product);
  const reused = options.reuseTemplateForCart ? templateCache.read() : null;
  const remote = reused ?? await boundedContext(await printineRequest(`/v1/design-products/${encodeURIComponent(product.sourceId!)}/customization-context?revision=${product.sourceVersion}`));
  const manifest = remote.manifest, design = remote.designReference, permissions = remote.customization;
  if (remote.schemaVersion !== 1 || remote.workId !== product.sourceId || remote.revision !== product.sourceVersion || remote.mode !== "easy_customize" ||
    remote.modelId !== product.sourceModelId || !Number.isSafeInteger(remote.modelVersion) || Number(remote.modelVersion) < 1 ||
    !record(manifest) || manifest.id !== remote.modelId || manifest.version !== remote.modelVersion ||
    !Array.isArray(manifest.variants) || !Array.isArray(manifest.placements) || !manifest.placements.length || !Array.isArray(manifest.views) ||
    !record(design) || design.modelId !== remote.modelId || design.modelVersion !== remote.modelVersion || !record(design.design_data) ||
    !Array.isArray(remote.assets) ||
    !record(remote.model) || remote.model.id !== remote.modelId || remote.model.frozenVersion !== remote.modelVersion)
    throw new PrintineApiError("The approved work or frozen Model data no longer matches this product.", 409);
  if (manifest.placements.some(item => !record(item) || typeof item.id !== "string" ||
    !Number.isFinite(item.widthMm) || !Number.isFinite(item.heightMm) || Number(item.widthMm) <= 0 || Number(item.heightMm) <= 0) ||
    manifest.views.some(view => !record(view) || !Array.isArray(view.layers) || view.layers.some(layer => !record(layer) || !record(layer.frame) ||
      ![layer.frame.x, layer.frame.y, layer.frame.width, layer.frame.height].every(Number.isFinite))))
    throw new PrintineApiError("The frozen Model geometry is unavailable.", 409);
  const selected = await selection;
  if (!selected.ok) throw selected.cause;
  const modelVariantId = selected.id;
  const selectedModelVariant = modelVariantId ? manifest.variants.find(item => record(item) && item.id === modelVariantId) : null;
  if (modelVariantId && !selectedModelVariant) throw new PrintineApiError("The selected Model specification is unavailable.", 409);
  if (modelVariantId && variant.sourceVariantId && modelVariantId !== variant.sourceVariantId)
    throw new PrintineApiError("The selected Model specification does not match this store SKU.", 409);
  const latest = easyCustomizationProduct(productId);
  const latestVariant = latest.variants.find(item => item.id === variantId);
  if (latest.sourceId !== product.sourceId || latest.sourceVersion !== product.sourceVersion || latest.sourceModelId !== product.sourceModelId ||
    latest.sourceAppId !== product.sourceAppId || latest.sourceEnvironment !== product.sourceEnvironment ||
    latestVariant?.status !== "active" || latestVariant.priceCents !== variant.priceCents)
    throw new PrintineApiError("The product changed while loading its template. Reload and try again.", 409);
  const cacheJson = !reused ? JSON.stringify(remote) : null;
  localizeResources(product, manifest);
  localizeResources(product, design);
  localizeResources(product, remote.assets);
  const context = { product, variant: { ...variant, priceCents: variant.priceCents }, manifest } as CustomizationContext;
  const basePlate = customizationBasePlate(context, assetId => {
    const assets = remote.assets as Row[];
    const asset = assets.find(item => item.id === assetId && item.role === "model");
    if (asset && typeof asset.url === "string") return asset.url;
    // Manifest resource URLs are already authorized and scoped to the approved work.
    const placement = (manifest.placements as Row[]).find(item => item.maskAssetId === assetId);
    if (typeof placement?.maskUrl === "string") return placement.maskUrl;
    const editorPlacement = (manifest.placements as Row[]).find(item => item.editorAssetId === assetId);
    if (typeof editorPlacement?.editorUrl === "string") return editorPlacement.editorUrl;
    for (const view of manifest.views as Row[]) {
      if (view.sourceAssetId === assetId && typeof view.sourceUrl === "string") return view.sourceUrl;
      const layer = (view.layers as Row[]).find(item => item.assetId === assetId);
      if (typeof layer?.assetUrl === "string") return layer.assetUrl;
    }
    return "";
  });
  const result = {
    schemaVersion: 1, mode: "easy_customize", workId: product.sourceId!, revision: product.sourceVersion!,
    modelId: product.sourceModelId!, modelVersion: Number(remote.modelVersion), basePlate,
    printAreas: (manifest.placements as Row[]).map(area => ({ id: area.id, name: area.name || area.code || area.id,
      widthMm: area.widthMm, heightMm: area.heightMm, maskAssetId: area.maskAssetId ?? null, maskUrl: area.maskUrl ?? null,
      editorAssetId: area.editorAssetId ?? null, editorUrl: area.editorUrl ?? null })),
    previewViews: customizationPreviewViews(context, basePlate), productInfo: customizationProductInfo(context),
    store: { productId: product.id, variantId: variant.id, sku: variant.sku, priceCents: variant.priceCents,
      currency: product.currency, sourceVariantId: variant.sourceVariantId },
    model: publicModel(remote.model), modelVariantId: modelVariantId ?? null,
    designReference: design as Row & EasyPreviewContext["designReference"],
    customization: { fields: record(permissions) && Array.isArray(permissions.fields) ? permissions.fields : [],
      background: record(permissions) && permissions.background === true },
    assets: rows(remote.assets).map(asset => ({ id: asset.id, url: asset.url, mime: asset.mime, role: asset.role })),
    approvedCustomization: remote.approvedCustomization, permissionIssues: remote.permissionIssues,
    capabilities: { approvedTemplateRead: true, editable: remote.editable === true, draftSave: false,
      checkout: Boolean(selectedModelVariant && product.sourceEnvironment === "development") },
  };
  if (cacheJson) templateCache.write(cacheJson);
  return result;
}
