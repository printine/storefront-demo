import { databaseTransaction } from "./database-transaction";
import { createOrLoadDraft, CustomizationDraftError, type CustomizationOwner } from "./customization-drafts";
import type { CustomizationContext } from "./customization";
import { getDb } from "./db";
import { CUSTOMIZATION_PREVIEW_RENDERER_VERSION } from "../customization-preview-version";

type ReusableRow = { id: string; variant_id: string; revision: number; updated_at: number; design_reference_json: string };

/** Only saved designs on the same immutable model and print geometry can transfer. */
export function reusableDraftForProduct(owners: CustomizationOwner[], context: CustomizationContext, sourceId?: string) {
  const { product, variant, manifest } = context;
  const query = getDb().prepare(`SELECT d.id, d.variant_id, d.revision, d.updated_at, d.design_reference_json
    FROM customization_drafts d JOIN customization_previews p ON p.draft_id=d.id AND p.revision=d.revision
    WHERE d.owner_kind=? AND d.owner_id=? AND d.product_id=? AND d.variant_id<>?
      AND d.model_id=? AND d.model_version=? AND d.app_id=? AND d.environment=? AND d.placement_ids_json=?
      AND d.revision>=2 AND (? IS NULL OR d.id=?) ORDER BY d.updated_at DESC, d.id DESC`);
  const candidates = owners.flatMap(owner => query.all(owner.kind, owner.id, product.id, variant.id, manifest.id, manifest.version,
    product.sourceAppId, product.sourceEnvironment, JSON.stringify(manifest.placements.map(area => area.id)), sourceId ?? null, sourceId ?? null) as ReusableRow[])
    .sort((a, b) => b.updated_at - a.updated_at || b.id.localeCompare(a.id));
  return candidates.find(row => {
    const sourceVariant = product.variants.find(item => item.id === row.variant_id && item.status === "active" && item.priceCents !== null);
    const reference = JSON.parse(row.design_reference_json) as Record<string, unknown>;
    if (!sourceVariant || reference.sourceVariantId !== (sourceVariant.sourceVariantId || "") ||
      reference.modelId !== manifest.id || reference.modelVersion !== manifest.version ||
      !reference.design_data || typeof reference.design_data !== "object" || Array.isArray(reference.design_data) ||
      !Array.isArray(reference.print_areas) || reference.print_areas.length !== manifest.placements.length) return false;
    return manifest.placements.every(area => (reference.print_areas as Record<string, unknown>[]).some(saved => saved &&
      saved.id === area.id && saved.widthMm === area.widthMm && saved.heightMm === area.heightMm &&
      (saved.maskAssetId ?? null) === (area.maskAssetId ?? null)));
  }) ?? null;
}

/** Clone rather than retarget: old carts and orders keep their original size and revision. */
export function reuseDraftForVariant(owner: CustomizationOwner, owners: CustomizationOwner[], context: CustomizationContext, sourceId: string) {
  const db = getDb();
  return databaseTransaction(db, () => {
    const source = reusableDraftForProduct(owners, context, sourceId);
    if (!source) throw new CustomizationDraftError("This saved design cannot be reused for this specification.", 409);
    const target = createOrLoadDraft(owner, context);
    // A separately saved design for this size always wins; never replace it automatically.
    if (target.revision > 1) return target;
    const reference = { ...JSON.parse(source.design_reference_json), variantId: context.variant.id,
      sourceVariantId: context.variant.sourceVariantId || "" };
    const revision = target.revision + 1;
    const timestamp = Math.floor(Date.now() / 1000);
    db.prepare("UPDATE customization_drafts SET design_reference_json=?, revision=?, updated_at=? WHERE id=? AND revision=?")
      .run(JSON.stringify(reference), revision, timestamp, target.id, target.revision);
    db.prepare(`INSERT INTO customization_previews
      (draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at)
      SELECT ?,?,?,?,?,?,mime_type,bytes,? FROM customization_previews WHERE draft_id=? AND revision=?`)
      .run(target.id, revision, owner.kind, owner.id, context.product.id, context.variant.id, timestamp, source.id, source.revision);
    db.prepare(`INSERT INTO customization_preview_views (draft_id,revision,view_id,owner_kind,owner_id,mime_type,bytes,created_at)
      SELECT ?,?,view_id,?,?,mime_type,bytes,? FROM customization_preview_views WHERE draft_id=? AND revision=?`)
      .run(target.id, revision, owner.kind, owner.id, timestamp, source.id, source.revision);
    db.prepare(`INSERT INTO customization_preview_view_versions (draft_id,revision,view_id,renderer_version,owner_kind,owner_id,mime_type,bytes,created_at)
      SELECT ?,?,view_id,renderer_version,?,?,mime_type,bytes,? FROM customization_preview_view_versions
      WHERE draft_id=? AND revision=? AND renderer_version=?`)
      .run(target.id, revision, owner.kind, owner.id, timestamp, source.id, source.revision, CUSTOMIZATION_PREVIEW_RENDERER_VERSION);
    return { id: target.id, revision, designReference: reference };
  });
}
