import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { customerFromRequest } from "./auth";
import { getDb } from "./db";
import { customizationOwnerActive } from "./customization-owner-active";
import { customizationContext, type CustomizationContext } from "./customization";
import { MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { archiveDesignCliparts } from "./design-cliparts";
import { collectOrderArtworks } from "./order-artworks";

const COOKIE = "printine_customization_guest";
const now = () => Math.floor(Date.now() / 1000);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export type CustomizationOwner = { kind: "customer" | "guest"; id: string; newGuestToken?: string };
type DraftRow = {
  id: string; owner_kind: "customer" | "guest"; owner_id: string; product_id: string; variant_id: string;
  model_id: string; model_version: number; app_id: string; environment: string;
  placement_ids_json: string; design_reference_json: string; revision: number;
};

export function customizationOwner(request: NextRequest, createGuest = false): CustomizationOwner | null {
  const customer = customerFromRequest(request);
  if (customer) return { kind: "customer", id: customer.id };
  if (request.headers.has("authorization") && !customer) return null;
  const token = request.cookies.get(COOKIE)?.value;
  if (token && /^[A-Za-z0-9_-]{40,80}$/.test(token)) return { kind: "guest", id: hash(token) };
  if (!createGuest) return null;
  const newGuestToken = randomBytes(32).toString("base64url");
  return { kind: "guest", id: hash(newGuestToken), newGuestToken };
}

/** A browser may still own a guest draft after the shopper signs in. */
export function customizationOwners(request: NextRequest): CustomizationOwner[] {
  const owners: CustomizationOwner[] = [];
  const customer = customerFromRequest(request);
  if (customer) owners.push({ kind: "customer", id: customer.id });
  if (request.headers.has("authorization") && !customer) return [];
  const token = request.cookies.get(COOKIE)?.value;
  if (token && /^[A-Za-z0-9_-]{40,80}$/.test(token)) owners.push({ kind: "guest", id: hash(token) });
  return owners;
}

export function setCustomizationCookie(response: NextResponse, owner: CustomizationOwner) {
  if (!owner.newGuestToken) return;
  response.cookies.set(COOKIE, owner.newGuestToken, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60,
  });
}

export function createOrLoadDraft(owner: CustomizationOwner, context: CustomizationContext, preferredId?: string) {
  if (!customizationOwnerActive(owner)) throw new CustomizationDraftError("Sign in required.", 401);
  const db = getDb();
  const { product, variant, manifest } = context;
  const timestamp = now();
  const sourceVariantId = variant.sourceVariantId || "";
  const initialReference = { schemaVersion: 1, sourceVariantId, design_data: {} };
  const find = db.prepare(`SELECT * FROM customization_drafts WHERE owner_kind=? AND owner_id=? AND product_id=? AND variant_id=?
    AND model_id=? AND model_version=? AND app_id=? AND environment=? AND (? IS NULL OR id=?)
    ORDER BY updated_at DESC, id DESC LIMIT 1`);
  const args = [owner.kind, owner.id, product.id, variant.id, manifest.id, manifest.version,
    product.sourceAppId, product.sourceEnvironment, preferredId ?? null, preferredId ?? null] as const;
  let row = find.get(...args) as DraftRow | undefined;
  if (!row && preferredId) throw new CustomizationDraftError("Design draft not found.", 404);
  if (!row) {
    db.prepare(`INSERT OR IGNORE INTO customization_drafts
      (id, owner_kind, owner_id, product_id, variant_id, model_id, model_version, app_id, environment,
       placement_ids_json, design_reference_json, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(`cd_${randomUUID()}`, owner.kind, owner.id, product.id, variant.id, manifest.id, manifest.version,
        product.sourceAppId, product.sourceEnvironment, JSON.stringify(manifest.placements.map((item) => item.id)), JSON.stringify(initialReference), timestamp, timestamp);
    row = find.get(...args) as DraftRow | undefined;
  }
  if (!row) throw new CustomizationDraftError("Could not start the design draft.", 500);
  const existing = JSON.parse(row.design_reference_json) as Record<string, unknown>;
  const placements = JSON.stringify(manifest.placements.map((item) => item.id));
  if (existing.sourceVariantId !== sourceVariantId || row.placement_ids_json !== placements) {
    db.prepare(`UPDATE customization_drafts SET placement_ids_json=?, design_reference_json=?, order_artwork_manifest_json=NULL, revision=revision+1, updated_at=? WHERE id=?`)
      .run(placements, JSON.stringify(initialReference), timestamp, row.id);
    return { id: row.id, revision: row.revision + 1, designReference: initialReference };
  }
  return { id: row.id, revision: row.revision, designReference: existing };
}

export class CustomizationDraftError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Resume an owned saved design with its original published template, including after a merchant upgrade. */
export async function customizationContextForOwnedDraft(owners: CustomizationOwner[], id: string, productId: string, variantId: string) {
  for (const owner of owners) {
    const row = getDb().prepare("SELECT * FROM customization_drafts WHERE id=? AND owner_kind=? AND owner_id=? AND product_id=? AND variant_id=?")
      .get(id, owner.kind, owner.id, productId, variantId) as DraftRow | undefined;
    if (!row) continue;
    const context = await customizationContext(productId, variantId, true, row.model_version);
    if (!context || context.manifest.id !== row.model_id || context.product.sourceAppId !== row.app_id || context.product.sourceEnvironment !== row.environment ||
      (JSON.parse(row.design_reference_json) as Record<string, unknown>).sourceVariantId !== (context.variant.sourceVariantId || "") ||
      JSON.stringify(context.manifest.placements.map(item => item.id)) !== row.placement_ids_json) return null;
    return { context, owner };
  }
  return null;
}

export async function saveDraft(owner: CustomizationOwner, id: string, baseRevision: number, variantId: string, designData: unknown, backgroundCustomized: unknown, isPartiallyCustomized: unknown, origin?: string) {
  const db = getDb();
  const row = db.prepare("SELECT * FROM customization_drafts WHERE id=? AND owner_kind=? AND owner_id=?")
    .get(id, owner.kind, owner.id) as DraftRow | undefined;
  if (!row) throw new CustomizationDraftError("Design draft not found.", 404);
  if (row.revision !== baseRevision) throw new CustomizationDraftError("The design changed in another tab. Reload before saving.", 409);
  const context = await customizationContext(row.product_id, row.variant_id, true, row.model_version);
  if (!context || context.manifest.id !== row.model_id || context.manifest.version !== row.model_version ||
    context.product.sourceAppId !== row.app_id || context.product.sourceEnvironment !== row.environment ||
    JSON.stringify(context.manifest.placements.map((item) => item.id)) !== row.placement_ids_json ||
    (JSON.parse(row.design_reference_json) as Record<string, unknown>).sourceVariantId !== (context.variant.sourceVariantId || "")) {
    throw new CustomizationDraftError("This product has changed. Start a new design from the product page.", 409);
  }
  if (variantId !== row.variant_id || !Number.isInteger(baseRevision) || baseRevision < 1 || !isRecord(designData)) throw new CustomizationDraftError("Invalid design draft.");
  const allowed = new Set(JSON.parse(row.placement_ids_json) as string[]);
  const entries = Object.entries(designData);
  if (entries.length > allowed.size || entries.some(([key, value]) => !allowed.has(key) || !isRecord(value))) throw new CustomizationDraftError("Design contains an unknown printable area.");
  for (const [, value] of entries) {
    const objects = (value as Record<string, unknown>).objects;
    if (objects !== undefined && (!Array.isArray(objects) || objects.length > 200)) throw new CustomizationDraftError("Design has an invalid object list.");
  }
  const hasTemporaryImage = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasTemporaryImage);
    if (!isRecord(value)) return false;
    return Object.entries(value).some(([key, item]) =>
      ((key === "src" || key === "url") && typeof item === "string" && /^(blob:|data:|javascript:)/i.test(item)) || hasTemporaryImage(item));
  };
  if (hasTemporaryImage(designData)) throw new CustomizationDraftError("An image has not finished uploading. Wait and save again.");
  if (backgroundCustomized !== undefined && !isRecord(backgroundCustomized)) throw new CustomizationDraftError("Invalid background settings.");
  if (isPartiallyCustomized !== undefined && isPartiallyCustomized !== 1) throw new CustomizationDraftError("Invalid customization settings.");
  try { await archiveDesignCliparts(owner, designData, origin); }
  catch (cause) { throw new CustomizationDraftError(cause instanceof Error ? cause.message : "Could not archive the original clipart.", 422); }
  const reference = {
    schemaVersion: 1, modelId: row.model_id, modelVersion: row.model_version, variantId: row.variant_id,
    sourceVariantId: context.variant.sourceVariantId || "",
    print_areas: context.manifest.placements.map(area => ({ id: area.id, code: area.code, name: area.name, widthMm: area.widthMm, heightMm: area.heightMm, maskAssetId: area.maskAssetId })),
    design_data: designData,
    ...(backgroundCustomized !== undefined ? { background_customized: backgroundCustomized } : {}),
    ...(isPartiallyCustomized === 1 ? { is_partially_customized: 1 } : {}),
  };
  const encoded = JSON.stringify(reference);
  if (Buffer.byteLength(encoded) > MAX_DESIGN_DOCUMENT_BYTES) throw new CustomizationDraftError("Design draft exceeds the 32 MB editable document limit.", 413);
  const { manifest } = collectOrderArtworks(db, reference, owner);
  const result = db.prepare(`UPDATE customization_drafts SET design_reference_json=?, order_artwork_manifest_json=?, revision=revision+1, updated_at=?
    WHERE id=? AND owner_kind=? AND owner_id=? AND revision=?`)
    .run(encoded, JSON.stringify(manifest), now(), id, owner.kind, owner.id, baseRevision);
  if (!result.changes) throw new CustomizationDraftError("The design changed in another tab. Reload before saving.", 409);
  return { id, revision: baseRevision + 1, designReference: reference };
}
