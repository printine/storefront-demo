import { databaseTransaction } from "./database-transaction";
import { timingSafeEqual } from "node:crypto";
import { imageMime } from "./catalog-image";
import { customizationContext, customizationPreviewViews, type CustomizationContext } from "./customization";
import type { CustomizationOwner } from "./customization-drafts";
import { getDb } from "./db";
import { CUSTOMIZATION_PREVIEW_RENDERER_VERSION } from "../customization-preview-version";

export const MAX_CUSTOMIZATION_PREVIEW_BYTES = 5 * 1024 * 1024;
export const MAX_CUSTOMIZATION_PREVIEW_BATCH_BYTES = 20 * 1024 * 1024;

// Cloudflare stores large documents as content-addressed chunk references.
// Cache only small metadata, scoped to the owner and exact document content.
const chunkMetadata = new Map<string, { sourceVariantId: string | null; hasDesignData: boolean }>();

type PreviewRow = {
  draft_id: string;
  revision: number;
  owner_kind: CustomizationOwner["kind"];
  owner_id: string;
  product_id: string;
  variant_id: string;
  mime_type: "image/png" | "image/webp";
  bytes: Uint8Array;
};

const previewUrl = (draftId: string, revision: number) =>
  `/api/store/customizations/${encodeURIComponent(draftId)}/preview?revision=${revision}`;

const viewPreviewUrl = (draftId: string, revision: number, viewId: string) =>
  `${previewUrl(draftId, revision)}&viewId=${encodeURIComponent(viewId)}&rendererVersion=${encodeURIComponent(CUSTOMIZATION_PREVIEW_RENDERER_VERSION)}`;

export function previewForDraftView(owner: CustomizationOwner, draftId: string, revision: number, viewId: string,
  rendererVersion = CUSTOMIZATION_PREVIEW_RENDERER_VERSION) {
  if (!Number.isSafeInteger(revision) || revision < 2 || rendererVersion !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION) return null;
  const row = getDb().prepare(`SELECT bytes, mime_type FROM customization_preview_view_versions
    WHERE draft_id=? AND revision=? AND view_id=? AND renderer_version=? AND owner_kind=? AND owner_id=?`)
    .get(draftId, revision, viewId, rendererVersion, owner.kind, owner.id) as Pick<PreviewRow, "bytes" | "mime_type"> | undefined;
  return row ? { previewUrl: viewPreviewUrl(draftId, revision, viewId), bytes: row.bytes, mimeType: row.mime_type } : null;
}

export function previewBytesForDraftRevision(draftId: string, revision: number): { bytes: Uint8Array; mimeType: string } | null {
  if (!Number.isSafeInteger(revision) || revision < 2) return null;
  const row = getDb().prepare("SELECT bytes, mime_type FROM customization_previews WHERE draft_id=? AND revision=?")
    .get(draftId, revision) as Pick<PreviewRow, "bytes" | "mime_type"> | undefined;
  return row ? { bytes: row.bytes, mimeType: row.mime_type } : null;
}

export function previewForDraftRevision(owner: CustomizationOwner, draftId: string, revision: number): { previewUrl: string; bytes: Uint8Array; mimeType: string } | null {
  if (!Number.isSafeInteger(revision) || revision < 2) return null;
  const row = getDb().prepare(`SELECT bytes, mime_type FROM customization_previews
    WHERE draft_id=? AND revision=? AND owner_kind=? AND owner_id=?`)
    .get(draftId, revision, owner.kind, owner.id) as Pick<PreviewRow, "bytes" | "mime_type"> | undefined;
  return row ? { previewUrl: previewUrl(draftId, revision), bytes: row.bytes, mimeType: row.mime_type } : null;
}

export class CustomizationPreviewError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function validatedMime(revision: number, bytes: Uint8Array, declaredMime: string) {
  if (!Number.isSafeInteger(revision) || revision < 2 || bytes.byteLength < 32 || bytes.byteLength > MAX_CUSTOMIZATION_PREVIEW_BYTES) {
    throw new CustomizationPreviewError("Invalid design preview.");
  }
  const mimeType = imageMime(bytes);
  if (!mimeType || !["image/png", "image/webp"].includes(mimeType) || mimeType !== declaredMime) {
    throw new CustomizationPreviewError("Upload a PNG or WebP design preview.");
  }
  return mimeType;
}

export function saveCustomizationPreview(owner: CustomizationOwner, draftId: string, revision: number, bytes: Uint8Array, declaredMime: string) {
  const mimeType = validatedMime(revision, bytes, declaredMime);
  const db = getDb();
  const draft = db.prepare(`SELECT id, product_id, variant_id, revision FROM customization_drafts
    WHERE id=? AND owner_kind=? AND owner_id=?`)
    .get(draftId, owner.kind, owner.id) as { id: string; product_id: string; variant_id: string; revision: number } | undefined;
  if (!draft) throw new CustomizationPreviewError("Design draft not found.", 404);
  if (draft.revision !== revision) throw new CustomizationPreviewError("The design changed. Render the current draft again.", 409);

  db.prepare(`INSERT OR IGNORE INTO customization_previews
    (draft_id, revision, owner_kind, owner_id, product_id, variant_id, mime_type, bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(draftId, revision, owner.kind, owner.id, draft.product_id, draft.variant_id, mimeType, bytes, Math.floor(Date.now() / 1000));
  const existing = previewForDraftRevision(owner, draftId, revision);
  if (!existing) throw new CustomizationPreviewError("Could not save the design preview.", 500);
  const matches = existing.mimeType === mimeType && existing.bytes.byteLength === bytes.byteLength &&
    timingSafeEqual(Buffer.from(existing.bytes), Buffer.from(bytes));
  if (!matches) throw new CustomizationPreviewError("A preview is already saved for this design revision.", 409);
  return { previewUrl: existing.previewUrl };
}

export async function saveCustomizationPreviewView(owner: CustomizationOwner, draftId: string, revision: number, viewId: string, bytes: Uint8Array, declaredMime: string,
  rendererVersion = CUSTOMIZATION_PREVIEW_RENDERER_VERSION) {
  const result = await saveCustomizationPreviewViews(owner, draftId, revision, [{ viewId, bytes, mimeType: declaredMime }], rendererVersion);
  return { previewUrl: result.views[0].previewUrl, primaryPreviewUrl: result.previewUrl, rendererVersion: result.rendererVersion };
}

/** All SDK previews belong to one fixed revision; validate once and save atomically. */
export async function saveCustomizationPreviewViews(owner: CustomizationOwner, draftId: string, revision: number,
  input: { viewId: string; bytes: Uint8Array; mimeType: string }[], rendererVersion = CUSTOMIZATION_PREVIEW_RENDERER_VERSION) {
  if (rendererVersion !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION)
    throw new CustomizationPreviewError("The preview renderer changed. Reload the product before generating another view.", 409);
  if (!input.length || input.length > 30 || new Set(input.map(item => item.viewId)).size !== input.length ||
    input.reduce((total, item) => total + item.bytes.byteLength, 0) > MAX_CUSTOMIZATION_PREVIEW_BATCH_BYTES)
    throw new CustomizationPreviewError("Invalid design preview collection.");
  const images = input.map(item => ({ ...item, mimeType: validatedMime(revision, item.bytes, item.mimeType) }));
  const db = getDb();
  const draft = db.prepare(`SELECT * FROM customization_drafts WHERE id=? AND owner_kind=? AND owner_id=?`)
    .get(draftId, owner.kind, owner.id) as { product_id: string; variant_id: string; model_id: string; model_version: number;
      app_id: string; environment: string; placement_ids_json: string; design_reference_json: string; revision: number } | undefined;
  if (!draft) throw new CustomizationPreviewError("Design draft not found.", 404);
  if (draft.revision !== revision) throw new CustomizationPreviewError("The design changed. Render the current draft again.", 409);
  const context = await customizationContext(draft.product_id, draft.variant_id, true, draft.model_version);
  const reference = JSON.parse(draft.design_reference_json) as { sourceVariantId?: string; design_data?: Record<string, unknown> };
  if (!context || context.manifest.id !== draft.model_id || context.manifest.version !== draft.model_version ||
    context.product.sourceAppId !== draft.app_id || context.product.sourceEnvironment !== draft.environment ||
    JSON.stringify(context.manifest.placements.map(item => item.id)) !== draft.placement_ids_json ||
    reference.sourceVariantId !== (context.variant.sourceVariantId || "") || !reference.design_data || !Object.keys(reference.design_data).length)
    throw new CustomizationPreviewError("This saved design's Model version or specification is unavailable.", 409);
  const views = customizationPreviewViews(context);
  if (images.some(item => !views.some(view => view.viewId === item.viewId))) throw new CustomizationPreviewError("Design view not found.", 404);
  return databaseTransaction(db, () => {
    const current = db.prepare("SELECT revision FROM customization_drafts WHERE id=? AND owner_kind=? AND owner_id=?")
      .get(draftId, owner.kind, owner.id) as { revision: number } | undefined;
    if (current?.revision !== revision) throw new CustomizationPreviewError("The design changed. Render the current draft again.", 409);
    const saved = images.map(({ viewId, bytes, mimeType }) => {
      db.prepare(`INSERT OR IGNORE INTO customization_preview_view_versions
      (draft_id, revision, view_id, renderer_version, owner_kind, owner_id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(draftId, revision, viewId, rendererVersion, owner.kind, owner.id, mimeType, bytes, Math.floor(Date.now() / 1000));
    const existing = previewForDraftView(owner, draftId, revision, viewId);
    if (!existing || existing.mimeType !== mimeType || existing.bytes.byteLength !== bytes.byteLength ||
      !timingSafeEqual(Buffer.from(existing.bytes), Buffer.from(bytes)))
      throw new CustomizationPreviewError("A preview is already saved for this design revision and view.", 409);
    if (views[0].viewId === viewId && !previewForDraftRevision(owner, draftId, revision))
      saveCustomizationPreview(owner, draftId, revision, bytes, mimeType);
    return { viewId, previewUrl: existing.previewUrl };
    });
    const primaryPreviewUrl = previewForDraftRevision(owner, draftId, revision)?.previewUrl ?? null;
    return { previewUrl: primaryPreviewUrl, views: saved, rendererVersion };
  });
}

export function currentPreviewForProduct(owner: CustomizationOwner, context: CustomizationContext, preferredId?: string, includeDesignData = true) {
  const { product, variant, manifest } = context;
  const db = getDb();
  const row = db.prepare(`SELECT d.id, d.revision, d.updated_at,
    CASE WHEN json_valid(d.design_reference_json) THEN json_extract(d.design_reference_json, '$.sourceVariantId') END AS source_variant_id,
    CASE WHEN json_valid(d.design_reference_json) THEN json_type(d.design_reference_json, '$.design_data') END AS design_type,
    CASE WHEN NOT json_valid(d.design_reference_json) THEN 'chunk:' || d.design_reference_json END AS design_storage_key,
    p.draft_id AS preview_draft_id
    FROM customization_drafts d
    LEFT JOIN customization_previews p ON p.draft_id=d.id AND p.revision=d.revision
    WHERE d.owner_kind=? AND d.owner_id=? AND d.product_id=? AND d.variant_id=?
      AND d.model_id=? AND d.model_version=? AND d.app_id=? AND d.environment=? AND d.placement_ids_json=?
      AND (? IS NULL OR d.id=?)
    ORDER BY d.updated_at DESC LIMIT 1`)
    .get(owner.kind, owner.id, product.id, variant.id, manifest.id, manifest.version,
      product.sourceAppId, product.sourceEnvironment, JSON.stringify(manifest.placements.map((item) => item.id)), preferredId ?? null, preferredId ?? null) as {
      id: string; revision: number; updated_at: number; source_variant_id: unknown; design_type: string | null;
      design_storage_key: string | null; preview_draft_id: string | null;
    } | undefined;
  if (!row || row.revision < 2) return null;
  let reference: { sourceVariantId?: unknown; design_data?: unknown } | undefined;
  function readReference() {
    if (reference) return reference;
    const document = db.prepare(`SELECT design_reference_json FROM customization_drafts
      WHERE id=? AND revision=? AND owner_kind=? AND owner_id=?`)
      .get(row!.id, row!.revision, owner.kind, owner.id) as { design_reference_json: string } | undefined;
    if (!document) return undefined;
    try { reference = JSON.parse(document.design_reference_json); } catch { return undefined; }
    return reference;
  }
  let sourceVariantId = row.source_variant_id;
  let hasDesignData = row.design_type === "object";
  if (row.design_storage_key) {
    // Prefixing the raw reference prevents the adapter from decoding it as a
    // returned document. SQLite JSON functions never run on a chunk pointer.
    const key = JSON.stringify([owner.kind, owner.id, row.id, row.revision, row.design_storage_key]);
    let metadata = chunkMetadata.get(key);
    if (!metadata) {
      const document = readReference();
      if (!document || typeof document !== "object") return null;
      const design = document.design_data;
      metadata = { sourceVariantId: typeof document.sourceVariantId === "string" ? document.sourceVariantId : null,
        hasDesignData: Boolean(design && typeof design === "object" && !Array.isArray(design) && Object.keys(design).length) };
      if (chunkMetadata.size >= 128) chunkMetadata.delete(chunkMetadata.keys().next().value!);
      chunkMetadata.set(key, metadata);
    }
    sourceVariantId = metadata.sourceVariantId;
    hasDesignData = metadata.hasDesignData;
  }
  const savedUrl = row.preview_draft_id ? previewUrl(row.id, row.revision) : null;
  if (sourceVariantId !== (variant.sourceVariantId || "")) return null;
  // Metadata must not materialize every image BLOB or the complete vector
  // document just to show an already saved cover.
  const readyViews = new Set((db.prepare(`SELECT view_id FROM customization_preview_view_versions
    WHERE draft_id=? AND revision=? AND renderer_version=? AND owner_kind=? AND owner_id=?`)
    .all(row.id, row.revision, CUSTOMIZATION_PREVIEW_RENDERER_VERSION, owner.kind, owner.id) as { view_id: string }[]).map(view => view.view_id));
  const views = customizationPreviewViews(context).map((view, index) => ({ ...view,
    previewUrl: readyViews.has(view.viewId) ? viewPreviewUrl(row.id, row.revision, view.viewId) : index === 0 ? savedUrl : null }));
  const needsRender = (!savedUrl || views.some(view => !view.previewUrl)) && hasDesignData;
  const designData = includeDesignData && needsRender ? readReference()?.design_data : undefined;
  return { draftId: row.id, revision: row.revision, updatedAt: row.updated_at, previewUrl: savedUrl,
    views, needsRender, rendererVersion: CUSTOMIZATION_PREVIEW_RENDERER_VERSION,
    ...(needsRender && designData && typeof designData === "object" && !Array.isArray(designData) && Object.keys(designData).length
      ? { designData } : {}) };
}
