import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import { parseCart } from "./shipping";
import { easyAssetPath, easyCustomizationContext, easyCustomizationProduct } from "./easy-customization-context";
import { validEasyCartSnapshot } from "./easy-cart-snapshots";
import { validateEasyCartDesign } from "./easy-cart-design";
import { artworkDigest, type PreparedArtwork } from "./order-artworks";
import { printineRequest, PrintineApiError } from "./printine";
import { imageMime } from "./catalog-image";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "../customization-images";
import type { CustomizationOwner } from "./customization-drafts";

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export type PreparedEasyOrderDesign = {
  id: string; digest: string; owner: CustomizationOwner; modelId: string; modelVersion: number;
  sourceVariantId: string; workId: string; workRevision: number;
  appId: string; environment: string; specificationTitle: string | null;
  reference: Row; artworks: Map<string, PreparedArtwork>;
};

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

/** Resolve only authorized approved-work assets. Nothing is archived remotely before the order is confirmed. */
export async function prepareEasyOrderDesigns(input: unknown, owners: CustomizationOwner[], origin: string) {
  const db = getDb(), prepared = new Map<string, PreparedEasyOrderDesign>();
  for (const line of parseCart(input, db) ?? []) {
    if (line.personalizationMode !== "easy_customize") continue;
    const id = line.designSessionId!;
    if (!validEasyCartSnapshot(id, line.productId, line.variantId, owners, db))
      throw new PrintineApiError("Your Easy Customize design is unavailable. Reopen the product and add it again.", 409);
    const row = db.prepare("SELECT * FROM easy_customization_snapshots WHERE id=?").get(id) as {
      owner_kind: "customer" | "guest"; owner_id: string; design_digest: string; design_reference_json: string;
      model_id: string; model_version: number; model_variant_id: string | null; work_id: string; work_revision: number;
      app_id: string; environment: string; specification_title: string | null;
    };
    const context = await easyCustomizationContext(line.productId, line.variantId, row.model_variant_id ?? undefined);
    if (context.workId !== row.work_id || context.revision !== row.work_revision || context.modelId !== row.model_id ||
      context.modelVersion !== row.model_version || !row.model_variant_id || !context.model.variants.some(variant => variant.id === row.model_variant_id))
      throw new PrintineApiError("The approved work or selected Model specification changed. Add the design again.", 409);
    const reference: Row = JSON.parse(row.design_reference_json);
    if (artworkDigest(reference) !== row.design_digest) throw new PrintineApiError("The saved Easy Customize design failed its integrity check.", 409);
    if (reference.mode !== "easy_customize" || reference.workId !== row.work_id || reference.workRevision !== row.work_revision ||
      reference.modelId !== row.model_id || reference.modelVersion !== row.model_version || reference.modelVariantId !== row.model_variant_id ||
      reference.variantId !== line.variantId)
      throw new PrintineApiError("The saved design identities do not match its approved snapshot.", 409);
    reference.design_data = validateEasyCartDesign(context, reference.design_data, origin, owners, db);
    // Legacy cart snapshots stored display pixels; the order freezes authoritative millimeters and mask identity.
    reference.print_areas = context.printAreas;
    const product = easyCustomizationProduct(line.productId);
    if (product.sourceAppId !== row.app_id || product.sourceEnvironment !== row.environment)
      throw new PrintineApiError("The saved design belongs to another App or environment.", 409);
    const artworks = new Map<string, PreparedArtwork>(), localized = new Map<string, string>();
    const provenance: Row[] = []; let total = 0;
    async function visit(value: unknown, depth = 0): Promise<void> {
      if (depth > 128) throw new PrintineApiError("The order design nesting is invalid.", 409);
      if (Array.isArray(value)) { for (const child of value) await visit(child, depth + 1); return; }
      if (!record(value)) return;
      if (String(value.type).toLowerCase() === "image") {
        const source = value.originSrc || value.src;
        if (typeof source !== "string") throw new PrintineApiError("An order image has no source.", 409);
        if (!/^\/api\/store\/customization-images\/[a-f0-9-]{36}$/.test(source)) {
          let local = localized.get(source);
          if (!local) {
            const asset = context.assets.find(candidate => candidate.url === source);
            if (!asset || !["artwork", "image"].includes(String(asset.role)))
              throw new PrintineApiError("The design image is outside this approved work.", 409);
            const url = new URL(source, origin), prefix = `/api/store/easy-customization-assets/${encodeURIComponent(product.id)}/`;
            if (url.origin !== origin || !url.pathname.startsWith(prefix) || url.hash || url.searchParams.get("revision") !== String(row.work_revision) ||
              [...url.searchParams.keys()].some(key => key !== "revision")) throw new PrintineApiError("The approved image revision is invalid.", 409);
            if (artworks.size >= 30) throw new PrintineApiError("The order item exceeds the 30-artwork limit.", 413);
            const path = url.pathname.slice(prefix.length).split("/").map(decodeURIComponent);
            const image = await imageBytes(await printineRequest(easyAssetPath(product, path, String(row.work_revision))));
            total += image.bytes.byteLength;
            if (total > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
            const sourceId = randomUUID(); local = `/api/store/customization-images/${sourceId}`;
            artworks.set(sourceId, { id: sourceId, file_name: `approved-${asset.id}`.slice(0, 200), mime_type: image.mime, bytes: image.bytes });
            localized.set(source, local);
            provenance.push({ source_id: sourceId, kind: "approved_working_asset", work_id: row.work_id, work_revision: row.work_revision, asset_id: asset.id });
          }
          value.src = local; value.originSrc = local;
          if (value.fullSizeSrc !== undefined) value.fullSizeSrc = local;
        }
        // Designer provenance is metadata, not a Fabric Pattern source. Keep it outside render objects.
        if (record(value.source) && value.source.kind === "approved_design_asset") delete value.source;
      }
      // Preserve authoritative object arrays and remove their stale serialized editor copy.
      if (Array.isArray(value.objects) && typeof value.object === "string") delete value.object;
      if (Array.isArray(value.objects)) await visit(value.objects, depth + 1);
      if (value.backgroundImage) await visit(value.backgroundImage, depth + 1);
    }
    for (const layout of Object.values(reference.design_data as Row)) await visit(layout);
    reference.asset_provenance = provenance;
    prepared.set(id, { id, digest: row.design_digest, owner: { kind: row.owner_kind, id: row.owner_id },
      modelId: row.model_id, modelVersion: row.model_version, sourceVariantId: row.model_variant_id,
      workId: row.work_id, workRevision: row.work_revision, appId: row.app_id, environment: row.environment,
      specificationTitle: row.specification_title, reference, artworks });
  }
  return prepared;
}
