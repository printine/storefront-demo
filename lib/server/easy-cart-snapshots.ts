import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { customizationOwnerActive } from "./customization-owner-active";
import { easyCustomizationContext, easyCustomizationProduct } from "./easy-customization-context";
import { validateEasyCartDesign } from "./easy-cart-design";
import { freezeEasyApprovedAssets } from "./easy-order-sources";
import { canonicalArtwork } from "./order-artworks";
import { imageMime } from "./catalog-image";
import { MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { MAX_CUSTOMIZATION_PREVIEW_BYTES } from "./customization-previews";
import type { CustomizationOwner } from "./customization-drafts";

export class EasyCartError extends Error { constructor(message: string, public status = 400) { super(message); } }
export const easyCartPreviewUrl = (id: string) => `/api/store/easy-customizations/${encodeURIComponent(id)}/preview`;
type Snapshot = { id: string; owner_kind: string; owner_id: string; product_id: string; variant_id: string; work_id: string; work_revision: number;
  model_id: string; model_version: number; model_variant_id: string | null; specification_title: string | null;
  app_id: string; environment: string; view_id: string; mime_type: string | null; bytes?: Uint8Array };

export async function saveEasyCartSnapshot(owner: CustomizationOwner, owners: CustomizationOwner[], input: Record<string, unknown>, origin: string) {
  if (typeof input.productId !== "string" || typeof input.variantId !== "string" || typeof input.viewId !== "string") throw new EasyCartError("Choose a product and design view.");
  if (input.modelVariantId !== undefined && input.modelVariantId !== null && (typeof input.modelVariantId !== "string" || !input.modelVariantId || input.modelVariantId.length > 120)) throw new EasyCartError("Choose an available specification.");
  const context = await easyCustomizationContext(input.productId, input.variantId, typeof input.modelVariantId === "string" ? input.modelVariantId : undefined, { reuseTemplateForCart: true });
  if (input.workId !== context.workId || input.workRevision !== context.revision || input.modelId !== context.modelId || input.modelVersion !== context.modelVersion ||
    !context.previewViews.some(view => view.viewId === input.viewId)) throw new EasyCartError("This approved design changed. Reload the product.", 409);
  const db = getDb();
  if (!customizationOwnerActive(owner)) throw new EasyCartError("Sign in required.", 401);
  let data;
  try { data = validateEasyCartDesign(context, input.designData, origin, owners, db); }
  catch (cause) { throw new EasyCartError(cause instanceof Error ? cause.message : "Invalid semi-custom design."); }
  const product = easyCustomizationProduct(input.productId);
  const modelVariant = context.model.variants.find(variant => variant.id === context.modelVariantId);
  if (context.model.variants.length && !modelVariant) throw new EasyCartError("Choose an available Model specification.");
  const specificationTitle = modelVariant ? Object.entries(modelVariant.optionValues).map(([name, value]) => `${name}: ${value}`).join(" · ") || String(modelVariant.name) : null;
  const reference = { schemaVersion: 1, mode: "easy_customize", workId: context.workId, workRevision: context.revision,
    modelId: context.modelId, modelVersion: context.modelVersion, variantId: input.variantId, previewViewId: input.viewId,
    modelVariantId: context.modelVariantId ?? null, optionValues: modelVariant?.optionValues ?? {},
    design_data: data, background_customized: context.designReference.background_customized,
    print_areas: context.printAreas, _easy_assets: [] as ReturnType<typeof freezeEasyApprovedAssets> };
  // Freeze the authoritative image allowlist once, alongside the validated design.
  // Checkout needs no remote context; background preparation uses only this revision.
  try { reference._easy_assets = freezeEasyApprovedAssets(reference, context.assets, { productId: product.id, workId: context.workId, workRevision: context.revision }); }
  catch (cause) { throw new EasyCartError(cause instanceof Error ? cause.message : "Invalid approved artwork.", 409); }
  const encoded = canonicalArtwork(JSON.parse(JSON.stringify(reference)));
  if (Buffer.byteLength(encoded) > MAX_DESIGN_DOCUMENT_BYTES) throw new EasyCartError("The design exceeds the 32 MB document limit.", 413);
  const digest = createHash("sha256").update(encoded).digest("hex");
  const find = () => db.prepare(`SELECT id, view_id, mime_type, specification_title FROM easy_customization_snapshots WHERE owner_kind=? AND owner_id=?
    AND product_id=? AND variant_id=? AND work_id=? AND work_revision=? AND design_digest=?`)
    .get(owner.kind, owner.id, product.id, input.variantId as string, context.workId, context.revision, digest) as Snapshot | undefined;
  let saved = find();
  if (!saved) {
    const count = db.prepare("SELECT count(*) AS n FROM easy_customization_snapshots WHERE owner_kind=? AND owner_id=?").get(owner.kind, owner.id) as { n: number };
    if (count.n >= 100) throw new EasyCartError("Your saved semi-custom designs have reached the 100-design limit.", 413);
    db.prepare(`INSERT OR IGNORE INTO easy_customization_snapshots
      (id,owner_kind,owner_id,product_id,variant_id,work_id,work_revision,model_id,model_version,model_variant_id,specification_title,app_id,environment,design_digest,design_reference_json,view_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(`ec_${randomUUID()}`, owner.kind, owner.id, product.id, input.variantId, context.workId, context.revision, context.modelId, context.modelVersion,
        context.modelVariantId ?? null, specificationTitle, product.sourceAppId, product.sourceEnvironment, digest, encoded, input.viewId, Math.floor(Date.now() / 1000));
    saved = find();
  }
  if (!saved) throw new EasyCartError("Could not save the semi-custom design.", 500);
  return { id: saved.id, revision: 1, viewId: saved.view_id, specificationTitle: saved.specification_title ?? undefined, previewReady: Boolean(saved.mime_type), previewUrl: easyCartPreviewUrl(saved.id) };
}

export function validEasyCartSnapshot(id: string, productId: string, variantId: string, owners: CustomizationOwner[], db: DatabaseSync = getDb()) {
  const row = db.prepare(`SELECT e.id,e.owner_kind,e.owner_id,e.work_id,e.work_revision,e.model_id,e.app_id,e.environment,e.mime_type,
    p.source_id,p.source_version,p.source_model_id,p.source_app_id,p.source_environment,p.status
    FROM easy_customization_snapshots e JOIN store_products p ON p.id=e.product_id
    WHERE e.id=? AND e.product_id=? AND e.variant_id=? AND p.source_kind='design_product' AND p.customization_mode='easy_customize'`)
    .get(id, productId, variantId) as (Snapshot & { source_id: string; source_version: number; source_model_id: string; source_app_id: string; source_environment: string; status: string }) | undefined;
  return Boolean(row && row.mime_type && row.status === "published" && owners.some(owner => owner.kind === row.owner_kind && owner.id === row.owner_id) &&
    row.work_id === row.source_id && row.work_revision === row.source_version && row.model_id === row.source_model_id && row.app_id === row.source_app_id && row.environment === row.source_environment);
}

export function readEasyCartPreview(id: string, owners: CustomizationOwner[], db: DatabaseSync = getDb()) {
  for (const owner of owners) {
    const row = db.prepare("SELECT mime_type,bytes FROM easy_customization_snapshots WHERE id=? AND owner_kind=? AND owner_id=? AND mime_type IS NOT NULL")
      .get(id, owner.kind, owner.id) as { mime_type: string; bytes: Uint8Array } | undefined;
    if (row) return row;
  }
  return null;
}

export async function saveEasyCartPreview(id: string, owners: CustomizationOwner[], bytes: Uint8Array, mime: string) {
  if (bytes.byteLength < 32 || bytes.byteLength > MAX_CUSTOMIZATION_PREVIEW_BYTES || !["image/png", "image/webp"].includes(mime) || imageMime(bytes) !== mime) throw new EasyCartError("Upload a PNG or WebP preview, 5 MB or smaller.");
  const db = getDb();
  const row = db.prepare("SELECT id,owner_kind,owner_id,product_id,variant_id,work_id,work_revision,model_id,model_version,model_variant_id,app_id,environment,view_id FROM easy_customization_snapshots WHERE id=?")
    .get(id) as Snapshot | undefined;
  if (!row || !owners.some(owner => owner.kind === row.owner_kind && owner.id === row.owner_id)) throw new EasyCartError("Saved design not found.", 404);
  // The immutable design was validated on save. This upload only attaches its display pixels;
  // local checkout freezes its identities; the background job revalidates upstream access.
  const product = easyCustomizationProduct(row.product_id);
  const variant = product.variants.find(item => item.id === row.variant_id && item.status === "active" && item.priceCents !== null);
  if (!variant || product.sourceId !== row.work_id || product.sourceVersion !== row.work_revision || product.sourceModelId !== row.model_id ||
    product.sourceAppId !== row.app_id || product.sourceEnvironment !== row.environment ||
    variant.sourceVariantId && variant.sourceVariantId !== row.model_variant_id) throw new EasyCartError("This approved design changed. Reload the product.", 409);
  db.prepare("UPDATE easy_customization_snapshots SET mime_type=?,bytes=? WHERE id=? AND mime_type IS NULL").run(mime, bytes, id);
  const existing = readEasyCartPreview(id, owners, db);
  if (!existing || existing.mime_type !== mime || existing.bytes.length !== bytes.length || !timingSafeEqual(Buffer.from(existing.bytes), Buffer.from(bytes))) throw new EasyCartError("A different preview is already saved for this design.", 409);
  return { previewUrl: easyCartPreviewUrl(id) };
}
