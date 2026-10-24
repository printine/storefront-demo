import type { BasePlate, DesignerProductInfo } from "@printine/pod-editor";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { getProduct, type StoreProduct, type StoreVariant } from "./products";
import type { CustomizationPreviewView } from "../customization-gallery";

type ManifestLayer = {
  id: string; role: string; name: string; placementId: string | null; assetId: string | null;
  frame: { x: number; y: number; width: number; height: number };
  blendMode?: string; opacity?: number; zIndex?: number; warp?: Record<string, unknown> | null;
};
type Manifest = {
  id: string; version: number;
  flags?: { defaultPrintColor?: string | null };
  variants: { id: string }[];
  placements: {
    id: string; code: string; name: string; widthMm: number; heightMm: number; maskAssetId: string | null;
    editorAssetId?: string | null; maskUrl?: string | null; editorUrl?: string | null
  }[];
  views: { id: string; name: string; defaultPrintColor?: string | null; sourceAssetId: string | null; layers: ManifestLayer[] }[];
  assetFiles?: Record<string, { fileName: string }>;
};

export type CustomizationContext = {
  product: StoreProduct;
  variant: StoreVariant & { priceCents: number };
  manifest: Manifest;
};

type ManifestRead = { expiresAt: number; pending: Promise<Manifest> };
const shared = globalThis as typeof globalThis & { __printineCustomizationManifests?: Map<string, ManifestRead> };
const manifestReads = shared.__printineCustomizationManifests ??= new Map<string, ManifestRead>();

export async function customizationContext(productId: string, variantId: string, fresh = false, version?: number): Promise<CustomizationContext | null> {
  // Check this product only. Reading the entire catalog for every canvas asset
  // multiplies Gateway requests while composing several views.
  const product = getProduct(productId);
  if (!product || product.status !== "published" || product.sourceKind !== "model" || product.customizationMode !== "full_custom" || !product.sourceId || !product.sourceVersion) return null;
  const modelVersion = version ?? product.sourceVersion;
  if (!Number.isSafeInteger(modelVersion) || modelVersion < 1 || modelVersion > product.sourceVersion) return null;
  const variant = product.variants.find((item) => item.id === variantId && item.status === "active" && item.priceCents !== null);
  if (!variant || variant.priceCents === null) return null;
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== product.sourceAppId || connection.environment !== product.sourceEnvironment) return null;
  let manifest: Manifest;
  try {
    const key = JSON.stringify([connection.apiBaseUrl, connection.appId, connection.environment, connection.verifiedAt, connection.keySuffix, product.sourceId, modelVersion]);
    const now = Date.now();
    for (const [id, read] of manifestReads) if (read.expiresAt <= now) manifestReads.delete(id);
    let read = fresh ? undefined : manifestReads.get(key);
    if (!read) {
      const pending = (async () => {
        const [source, snapshot] = await Promise.all([
          printineRequest(`/v1/models/${encodeURIComponent(product.sourceId!)}`).then(response => response.json() as Promise<{ id: string; publishedVersion: number }>),
          printineRequest(`/v1/models/${encodeURIComponent(product.sourceId!)}/manifest?version=${modelVersion}`).then(response => response.json() as Promise<Manifest>),
        ]);
        if (source.id !== product.sourceId || !Number.isSafeInteger(source.publishedVersion) || source.publishedVersion < modelVersion) throw new Error("Published Model unavailable.");
        return snapshot;
      })();
      read = { expiresAt: now + 15_000, pending };
      if (manifestReads.size >= 128) manifestReads.delete(manifestReads.keys().next().value!);
      manifestReads.set(key, read);
      pending.catch(() => { if (manifestReads.get(key)?.pending === pending) manifestReads.delete(key); });
    }
    manifest = await read.pending;
  } catch { return null; }
  const current = connectionStatus();
  const latest = getProduct(productId);
  const latestVariant = latest?.variants.find(item => item.id === variantId);
  if (current.appId !== connection.appId || current.environment !== connection.environment || !current.connected ||
    !latest || latest.status !== "published" || latest.sourceId !== product.sourceId || latest.sourceVersion !== product.sourceVersion ||
    latest.sourceAppId !== product.sourceAppId || latest.sourceEnvironment !== product.sourceEnvironment ||
    latestVariant?.status !== "active" || latestVariant.priceCents === null || latestVariant.sourceVariantId !== variant.sourceVariantId) return null;
  if (manifest.id !== product.sourceId || manifest.version !== modelVersion || !Array.isArray(manifest.variants) || !Array.isArray(manifest.placements) || !Array.isArray(manifest.views) || !manifest.placements.length) return null;
  if (manifest.placements.some((item) => !item || typeof item.id !== "string" || !Number.isFinite(item.widthMm) || !Number.isFinite(item.heightMm) || item.widthMm <= 0 || item.heightMm <= 0)) return null;
  if (manifest.views.some((view) => !view || !Array.isArray(view.layers) || view.layers.some((layer) => !layer || typeof layer.role !== "string" || !layer.frame || ![layer.frame.x, layer.frame.y, layer.frame.width, layer.frame.height].every(Number.isFinite)))) return null;
  if (variant.sourceVariantId ? !manifest.variants.some((item) => item.id === variant.sourceVariantId) : manifest.variants.length > 0) return null;
  return { product, variant: { ...variant, priceCents: variant.priceCents }, manifest };
}

function modelAssetUrl(context: CustomizationContext, assetId: string | null): string {
  if (!assetId) return "";
  const filename = context.manifest.assetFiles?.[assetId]?.fileName;
  if (!filename) return "";
  return `/api/store/customization-model-assets/${encodeURIComponent(context.product.id)}/${encodeURIComponent(assetId)}/${encodeURIComponent(filename)}?variant=${encodeURIComponent(context.variant.id)}&version=${context.manifest.version}`;
}

function workspaceOverlay(width: number, height: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect id="bg" width="${width}" height="${height}" fill="transparent"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function printMaterial(value: unknown): { defaultPrintColor?: string | null } {
  if (value === null) return { defaultPrintColor: null };
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? { defaultPrintColor: value.toUpperCase() } : {};
}

export function customizationBasePlate(context: CustomizationContext, assetUrl?: (assetId: string) => string): BasePlate {
  const material = printMaterial(context.manifest.flags?.defaultPrintColor);
  const imageFor = (assetId: string | null) => assetId ? assetUrl?.(assetId) ?? modelAssetUrl(context, assetId) : "";
  const areas: BasePlate["areas"] = context.manifest.placements.map((placement, index) => {
    const scale = 1600 / Math.max(placement.widthMm, placement.heightMm);
    const width = Math.max(1, Math.round(placement.widthMm * scale));
    const height = Math.max(1, Math.round(placement.heightMm * scale));
    const image = imageFor(placement.editorAssetId || placement.maskAssetId);
    if (placement.editorAssetId && !image) throw new PrintineApiError("The editor print-area SVG is unavailable.", 409);
    return {
      ...material, id: placement.id, name: placement.id, display_name: placement.name || placement.code,
      image: image || workspaceOverlay(width, height),
      width, height, is_default: index === 0 ? 1 : 0,
    };
  });
  const renders: BasePlate["renders"] = context.manifest.views.flatMap((view, viewIndex) => {
    const layers = [...view.layers].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    const background = layers.find((layer) => layer.role === "background" && imageFor(layer.assetId));
    if (!background) return [];
    const renderAreas: BasePlate["renders"][number]["render_areas"] = [];
    layers.forEach((layer, layerIndex) => {
      const image = imageFor(layer.assetId);
      if (!image || layer.role === "thumbnail") return;
      const frame = layer.frame || { x: 0, y: 0, width: 0, height: 0 };
      const common = {
        id: viewIndex * 1000 + layerIndex, name: layer.name || layer.role, image,
        width: frame.width, height: frame.height, x: frame.x, y: frame.y, texture: ""
      };
      const area = areas.find((item) => item.id === layer.placementId);
      if (layer.role === "printable" && area) {
        const printBase = printMaterial(view.defaultPrintColor !== undefined ? view.defaultPrintColor : material.defaultPrintColor);
        renderAreas.push({
          ...common, ...printBase, design: 1, area, texture_transform: {
            ...(layer.warp || {}), blendMode: layer.warp?.blendMode || layer.blendMode || "multiply",
            // The editor duplicates this one control in layer and warp metadata.
            opacity: printBase.defaultPrintColor ? layer.opacity ?? layer.warp?.opacity ?? 1 : layer.warp?.opacity ?? layer.opacity ?? 1,
          }
        });
      } else {
        renderAreas.push({ ...common, design: 0, export: { blend: layer.blendMode || "normal", opacity: layer.opacity ?? 1 } });
      }
    });
    const image = imageFor(view.sourceAssetId) || imageFor(background.assetId);
    return [{ ...printMaterial(view.defaultPrintColor !== undefined ? view.defaultPrintColor : material.defaultPrintColor), id: viewIndex + 1, image, preview_image: image, render_areas: renderAreas }];
  });
  return {
    ...material, id: context.manifest.id, colors: [], preview_img01: "", preview_img02: "", custom_color: 0,
    custom_shape: 0, areas, renders, render_list: renders.map((item) => ({ id: item.id })), td_renders: []
  };
}

export function customizationPreviewViews(context: CustomizationContext, basePlate = customizationBasePlate(context)): CustomizationPreviewView[] {
  return basePlate.renders.map(render => {
    const view = context.manifest.views[render.id - 1];
    return { viewId: view.id, renderId: render.id, name: view.name || `View ${render.id}`, previewUrl: null };
  });
}

export function customizationProductInfo(context: CustomizationContext): DesignerProductInfo {
  const imageUrl = context.product.imageUrls[0] || (!context.product.sourceImageHidden ? `/api/store/printine-images/${context.product.id}` : null);
  return {
    title: context.product.title, imageUrl, price: context.variant.priceCents / 100,
    currency: context.product.currency, variantTitle: context.variant.title
  };
}

export function manifestAsset(context: CustomizationContext, assetId: string, filename: string) {
  const file = context.manifest.assetFiles?.[assetId];
  return file?.fileName === filename;
}
