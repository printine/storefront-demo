import { createHash } from "node:crypto";
import { getDb } from "./db";
import { parseCart } from "./shipping";
import { easyCustomizationProduct } from "./easy-customization-context";
import { validEasyCartSnapshot } from "./easy-cart-snapshots";
import { artworkDigest, type PreparedArtwork } from "./order-artworks";
import { connectionStatus, printineRequest, PrintineApiError } from "./printine";
import { imageMime } from "./catalog-image";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "../customization-images";
import { MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { easyUploadedImageId, freezeEasyApprovedAssets, frozenEasyAssetPath, frozenEasyImageSources, savedEasyApprovedAssets } from "./easy-order-sources";
import type { CustomizationOwner } from "./customization-drafts";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export type FrozenEasyOrderIdentity = {
  productId: string; variantId: string; digest: string; modelId: string; modelVersion: number;
  sourceVariantId: string; workId: string; workRevision: number; appId: string; environment: string;
};
export type PreparedEasyArtwork = PreparedArtwork & { owner?: CustomizationOwner };
export type PreparedEasyOrderDesign = FrozenEasyOrderIdentity & {
  id: string; owner: CustomizationOwner; specificationTitle: string | null;
  reference: Row; artworks: Map<string, PreparedEasyArtwork>;
};
const changed = () => new PrintineApiError("The saved Easy Customize design failed its identity or integrity check. Add it again.", 409);

function assertOriginalConnection(identity: FrozenEasyOrderIdentity) {
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== identity.appId || connection.environment !== identity.environment)
    throw new PrintineApiError("Reconnect the original App and environment before preparing this order.", 409);
}

function validateFrozenReference(identity: FrozenEasyOrderIdentity, reference: Row) {
  if (![identity.productId, identity.variantId, identity.modelId, identity.sourceVariantId, identity.workId, identity.appId, identity.environment]
    .every(value => typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\x00-\x1f]/.test(value)) ||
    !Number.isSafeInteger(identity.modelVersion) || identity.modelVersion < 1 || !Number.isSafeInteger(identity.workRevision) || identity.workRevision < 1 ||
    !/^[a-f0-9]{64}$/.test(identity.digest) || artworkDigest(reference) !== identity.digest ||
    reference.schemaVersion !== 1 || reference.mode !== "easy_customize" || reference.workId !== identity.workId || reference.workRevision !== identity.workRevision ||
    reference.modelId !== identity.modelId || reference.modelVersion !== identity.modelVersion || reference.modelVariantId !== identity.sourceVariantId ||
    reference.variantId !== identity.variantId || !Array.isArray(reference.print_areas) || !reference.print_areas.length || reference.print_areas.length > 30 ||
    reference.print_areas.some(area => !record(area) || typeof area.id !== "string" || !area.id ||
      typeof area.widthMm !== "number" || !Number.isFinite(area.widthMm) || area.widthMm <= 0 ||
      typeof area.heightMm !== "number" || !Number.isFinite(area.heightMm) || area.heightMm <= 0)) throw changed();
  const sources = frozenEasyImageSources(reference, identity);
  savedEasyApprovedAssets(reference, identity);
  return sources;
}

function verifiedLocalArtwork(source: PreparedArtwork) {
  if (!source.bytes.length || source.bytes.length > MAX_CUSTOMIZATION_IMAGE_BYTES ||
    !["image/png", "image/jpeg", "image/webp"].includes(source.mime_type) || imageMime(source.bytes) !== source.mime_type)
    throw new PrintineApiError("An original order image is invalid or exceeds the 10 MB artwork limit.", 409);
}

/** HTTP checkout is local-only. The immutable cart design was validated against its approved template on save. */
export function prepareEasyOrderDesignsLocal(input: unknown, owners: CustomizationOwner[]) {
  const db = getDb(), prepared = new Map<string, PreparedEasyOrderDesign>();
  const cart = parseCart(input, db);
  if (!cart) throw new PrintineApiError("Review your bag before checkout.", 409);
  for (const line of cart) {
    if (line.personalizationMode !== "easy_customize") continue;
    const id = line.designSessionId!;
    if (!validEasyCartSnapshot(id, line.productId, line.variantId, owners, db))
      throw new PrintineApiError("Your Easy Customize design is unavailable. Reopen the product and add it again.", 409);
    const row = db.prepare("SELECT * FROM easy_customization_snapshots WHERE id=?").get(id) as {
      owner_kind: "customer" | "guest"; owner_id: string; design_digest: string; design_reference_json: string;
      model_id: string; model_version: number; model_variant_id: string | null; work_id: string; work_revision: number;
      app_id: string; environment: string; specification_title: string | null; view_id: string;
    };
    const identity: FrozenEasyOrderIdentity = { productId: line.productId, variantId: line.variantId, digest: row.design_digest,
      modelId: row.model_id, modelVersion: row.model_version, sourceVariantId: row.model_variant_id!, workId: row.work_id,
      workRevision: row.work_revision, appId: row.app_id, environment: row.environment };
    let reference: Row;
    try { const parsed: unknown = JSON.parse(row.design_reference_json); if (!record(parsed)) throw changed(); reference = parsed; }
    catch { throw changed(); }
    const sources = validateFrozenReference(identity, reference);
    if (reference.previewViewId !== row.view_id) throw changed();
    // This helper only reads the local catalog and saved App binding; no key-info or template request.
    const product = easyCustomizationProduct(line.productId);
    const variant = product.variants.find(item => item.id === line.variantId && item.status === "active" && item.priceCents !== null);
    if (!variant || product.sourceId !== identity.workId || product.sourceVersion !== identity.workRevision || product.sourceModelId !== identity.modelId ||
      product.sourceAppId !== identity.appId || product.sourceEnvironment !== identity.environment ||
      variant.sourceVariantId && variant.sourceVariantId !== identity.sourceVariantId) throw changed();
    const artworks = new Map<string, PreparedEasyArtwork>(); let total = 0;
    const find = db.prepare("SELECT id,file_name,mime_type,bytes FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?");
    for (const source of sources) {
      const imageId = easyUploadedImageId(source); if (!imageId) continue;
      let image: PreparedArtwork | undefined, imageOwner: CustomizationOwner | undefined;
      for (const owner of owners) {
        image = find.get(imageId, owner.kind, owner.id) as PreparedArtwork | undefined;
        if (image) { imageOwner = owner; break; }
      }
      if (!image || !imageOwner) throw new PrintineApiError("An original artwork is missing or is owned by another customer. Restore it before checkout.", 409);
      verifiedLocalArtwork(image); total += image.bytes.length;
      if (total > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
      artworks.set(imageId, { ...image, owner: { ...imageOwner }, bytes: new Uint8Array(image.bytes) });
    }
    prepared.set(id, { ...identity, id, owner: { kind: row.owner_kind, id: row.owner_id }, specificationTitle: row.specification_title, reference, artworks });
  }
  return prepared;
}

/** Compatibility for existing callers; awaiting this function never performs remote I/O. */
export async function prepareEasyOrderDesigns(input: unknown, owners: CustomizationOwner[], origin?: string) {
  void origin;
  return prepareEasyOrderDesignsLocal(input, owners);
}

async function imageBytes(response: Response) {
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!response.ok || !response.body || !mime || !["image/png", "image/jpeg", "image/webp"].includes(mime))
    throw new PrintineApiError("An approved order image is unavailable.", 409);
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_CUSTOMIZATION_IMAGE_BYTES) throw new PrintineApiError("An order image exceeds the 10 MB artwork limit.", 413);
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (!size || imageMime(bytes) !== mime) throw new PrintineApiError("The approved order image content is invalid.", 409);
  return { mime, bytes };
}

async function legacyApprovedAssets(identity: FrozenEasyOrderIdentity, reference: Row) {
  assertOriginalConnection(identity);
  const response = await printineRequest(`/v1/design-products/${encodeURIComponent(identity.workId)}/customization-context?revision=${identity.workRevision}`);
  assertOriginalConnection(identity);
  if (!response.ok || !response.body) throw changed();
  let size = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) {
    size += chunk.byteLength;
    if (size > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The approved editor context exceeds 32 MB.", 413);
    controller.enqueue(chunk);
  } }));
  const context: unknown = await new Response(body).json();
  if (!record(context) || context.schemaVersion !== 1 || context.mode !== "easy_customize" || context.workId !== identity.workId ||
    context.revision !== identity.workRevision || context.modelId !== identity.modelId || context.modelVersion !== identity.modelVersion ||
    !record(context.manifest) || context.manifest.id !== identity.modelId || context.manifest.version !== identity.modelVersion ||
    !Array.isArray(context.manifest.variants) || !context.manifest.variants.some(variant => record(variant) && variant.id === identity.sourceVariantId) ||
    !Array.isArray(context.assets)) throw changed();
  const remotePrefix = `/v1/design-products/${encodeURIComponent(identity.workId)}/customization-assets/`;
  const assets = context.assets.filter(record).map(asset => {
    if (typeof asset.url !== "string" || !asset.url.startsWith(remotePrefix)) return asset;
    const source = `/api/store/easy-customization-assets/${encodeURIComponent(identity.productId)}/` + asset.url.slice(remotePrefix.length);
    frozenEasyAssetPath(source, identity);
    return { ...asset, url: source };
  });
  return freezeEasyApprovedAssets(reference, assets, identity);
}

function approvedSourceId(identity: FrozenEasyOrderIdentity, source: string) {
  const hex = createHash("sha256").update(JSON.stringify(["printine-easy-order-asset-v1", identity.appId, identity.environment,
    identity.productId, identity.workId, identity.workRevision, identity.digest, source])).digest("hex").slice(0, 32).split("");
  hex[12] = "5"; hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  const value = hex.join(""); return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

/** Background only: resolve the frozen work/revision without consulting a later product or customer draft. */
export async function resolveFrozenEasyOrderDesign(identity: FrozenEasyOrderIdentity, frozenReference: Row,
  localArtworks: ReadonlyMap<string, PreparedArtwork>): Promise<{ reference: Row; artworks: Map<string, PreparedArtwork> }> {
  const sources = validateFrozenReference(identity, frozenReference);
  assertOriginalConnection(identity);
  const reference = structuredClone(frozenReference), artworks = new Map<string, PreparedArtwork>(); let total = 0;
  for (const source of sources) {
    const id = easyUploadedImageId(source); if (!id) continue;
    const image = localArtworks.get(id);
    if (!image || image.id !== id) throw new PrintineApiError("The order's private original artwork is missing.", 409);
    verifiedLocalArtwork(image); total += image.bytes.length;
    if (total > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
    artworks.set(id, image);
  }
  const approvedSources = sources.filter(source => !easyUploadedImageId(source));
  const assets = savedEasyApprovedAssets(reference, identity) ?? (approvedSources.length ? await legacyApprovedAssets(identity, reference) : []);
  const downloaded = new Map<string, { mime: string; bytes: Uint8Array }>(); let next = 0, stopped = false;
  async function readImages() {
    while (!stopped && next < assets.length) {
      const asset = assets[next++];
      try {
        assertOriginalConnection(identity);
        const image = await imageBytes(await printineRequest(frozenEasyAssetPath(asset.source, identity)));
        assertOriginalConnection(identity);
        if (image.mime !== asset.mime) throw new PrintineApiError("The approved image content type changed.", 409);
        total += image.bytes.length;
        if (total > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
        downloaded.set(asset.source, image);
      } catch (cause) { stopped = true; throw cause; }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(3, assets.length) }, readImages));
  const failure = results.find(result => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
  const localized = new Map<string, string>(), provenance: Row[] = [];
  for (const asset of assets) {
    const image = downloaded.get(asset.source)!;
    const id = approvedSourceId(identity, asset.source);
    if (artworks.has(id)) throw changed();
    localized.set(asset.source, `/api/store/customization-images/${id}`);
    artworks.set(id, { id, file_name: `approved-${asset.id}`.slice(0, 200), mime_type: image.mime, bytes: image.bytes });
    provenance.push({ source_id: id, kind: "approved_working_asset", work_id: identity.workId, work_revision: identity.workRevision, asset_id: asset.id });
  }
  if (total > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
  function localize(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(localize); return; }
    if (!record(value)) return;
    if (String(value.type).toLowerCase() === "image") {
      const local = localized.get(String(value.originSrc || value.src));
      if (local) { value.src = local; value.originSrc = local; if (value.fullSizeSrc !== undefined) value.fullSizeSrc = local; }
      if (record(value.source) && value.source.kind === "approved_design_asset") delete value.source;
    }
    if (Array.isArray(value.objects) && typeof value.object === "string") delete value.object;
    if (Array.isArray(value.objects)) localize(value.objects);
    if (value.backgroundImage) localize(value.backgroundImage);
  }
  for (const layout of Object.values(reference.design_data as Row)) localize(layout);
  delete reference._easy_assets;
  reference.asset_provenance = provenance;
  return { reference, artworks };
}
