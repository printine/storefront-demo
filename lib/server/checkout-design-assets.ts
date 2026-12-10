import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { MAX_COMPRESSED_DESIGN_BYTES, MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "../customization-images";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { collectOrderArtworks, type PreparedArtwork } from "./order-artworks";
import { prepareDesignDocuments } from "./order-design-documents";
import { resolveFrozenEasyOrderDesign, type FrozenEasyOrderIdentity, type PreparedEasyOrderDesign } from "./easy-order-designs";
import { printineRequest, connectionStatus, PrintineApiError } from "./printine";
import type { CustomizationOwner } from "./customization-drafts";
import type { StoredDesignDocument } from "./frozen-order-documents";

type Row = Record<string, unknown>;
export type CheckoutDesignReference = { asset_id: string; design_sha256: string; artwork_archive_required: true };
type ArchiveReference = CheckoutDesignReference;
export type FrozenDesignIdentity = {
  productId: string; variantId: string; draftId: string; revision: number;
  modelId: string; modelVersion: number; appId: string; environment: string; sourceVariantId: string;
  mode: "full_custom" | "easy_customize"; owner: CustomizationOwner;
  workId?: string; workRevision?: number; digest?: string;
};
type Artwork = { sha256: string; source_ids: string[]; file_name: string; mime_type: string; byte_length: number };
type Manifest = { schema_version: 1; design_sha256: string; faces: Row[]; artworks: Artwork[] };
type PrivateDesign = { identity_json: string; prepared: number; manifest_json: string | null; archive_reference_json: string | null };
const object = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const imageId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const changed = () => new PrintineApiError("The checkout design changed or its original artwork is unavailable. Review your bag again.", 409);

function validateIdentity(identity: FrozenDesignIdentity, index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !["full_custom", "easy_customize"].includes(identity.mode) ||
    ![identity.productId, identity.variantId, identity.draftId, identity.modelId, identity.appId, identity.environment, identity.sourceVariantId, identity.owner?.id]
      .every(value => typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\x00-\x1f]/.test(value)) ||
    !["customer", "guest"].includes(identity.owner.kind) || !Number.isSafeInteger(identity.revision) || identity.revision < 1 ||
    !Number.isSafeInteger(identity.modelVersion) || identity.modelVersion < 1 || identity.digest !== undefined && !sha(identity.digest)) throw changed();
  if (identity.mode === "easy_customize" && (identity.revision !== 1 || !identity.workId || !Number.isSafeInteger(identity.workRevision) || identity.workRevision! < 1 || !sha(identity.digest))) throw changed();
}

function manifestFrom(text: string): Manifest {
  if (Buffer.byteLength(text) > 1024 * 1024) throw changed();
  const value: unknown = JSON.parse(text);
  if (!object(value) || value.schema_version !== 1 || !sha(value.design_sha256) || !Array.isArray(value.faces) || !value.faces.length || value.faces.length > 30 ||
    value.faces.some(face => !object(face)) || !Array.isArray(value.artworks) || value.artworks.length > 30) throw changed();
  let bytes = 0; const sources = new Map<string, string>();
  for (const artwork of value.artworks) {
    if (!object(artwork) || !sha(artwork.sha256) || !Array.isArray(artwork.source_ids) || !artwork.source_ids.length ||
      artwork.source_ids.some(id => !imageId(id)) || typeof artwork.file_name !== "string" ||
      !["image/png", "image/jpeg", "image/webp"].includes(String(artwork.mime_type)) || !Number.isSafeInteger(artwork.byte_length) ||
      Number(artwork.byte_length) < 1 || Number(artwork.byte_length) > MAX_CUSTOMIZATION_IMAGE_BYTES) throw changed();
    for (const id of artwork.source_ids as string[]) {
      if (sources.has(id) && sources.get(id) !== artwork.sha256) throw changed();
      sources.set(id, artwork.sha256);
    }
    bytes += Number(artwork.byte_length);
  }
  if (bytes > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB artwork limit.", 413);
  return value as Manifest;
}

function referenceFrom(text: string): ArchiveReference {
  const value: unknown = JSON.parse(text);
  if (!object(value) || typeof value.asset_id !== "string" || !/^fda_[a-f0-9-]{36}$/.test(value.asset_id) || !sha(value.design_sha256) || value.artwork_archive_required !== true)
    throw new PrintineApiError("The frozen Printine archive reference is invalid.", 409);
  return value as ArchiveReference;
}

function sameIdentity(saved: FrozenDesignIdentity, requested: FrozenDesignIdentity) {
  return ["productId", "variantId", "draftId", "revision", "modelId", "modelVersion", "appId", "environment", "sourceVariantId", "mode", "workId", "workRevision"]
    .every(key => saved[key as keyof FrozenDesignIdentity] === requested[key as keyof FrozenDesignIdentity]) &&
    saved.owner.kind === requested.owner.kind && saved.owner.id === requested.owner.id && (!requested.digest || saved.digest === requested.digest);
}

function copyImage(db: DatabaseSync, orderId: string, index: number, sourceId: string, owner: CustomizationOwner, expected?: Artwork) {
  const source = db.prepare("SELECT mime_type,length(bytes) AS byte_length FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?")
    .get(sourceId, owner.kind, owner.id) as { mime_type: string; byte_length: number } | undefined;
  if (!source || source.byte_length < 1 || source.byte_length > MAX_CUSTOMIZATION_IMAGE_BYTES ||
    !["image/png", "image/jpeg", "image/webp"].includes(source.mime_type) || expected && (source.mime_type !== expected.mime_type || source.byte_length !== expected.byte_length)) throw changed();
  const result = db.prepare(`INSERT INTO demo_order_item_checkout_images(order_id,item_index,source_id,owner_kind,owner_id,file_name,mime_type,bytes)
    SELECT ?,?,id,owner_kind,owner_id,file_name,mime_type,bytes FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?`)
    .run(orderId, index, sourceId, owner.kind, owner.id);
  if (result.changes !== 1) throw changed();
  return source.byte_length;
}

/** Synchronous local outbox write. The caller's order transaction owns all copies. */
export function freezeCheckoutDesign(db: DatabaseSync, orderId: string, index: number, identity: FrozenDesignIdentity, easy?: PreparedEasyOrderDesign): void {
  validateIdentity(identity, index);
  databaseTransaction(db, () => {
    const existing = db.prepare("SELECT identity_json FROM demo_order_item_designs WHERE order_id=? AND item_index=?").get(orderId, index) as { identity_json: string } | undefined;
    if (existing) { if (!sameIdentity(JSON.parse(existing.identity_json), identity)) throw changed(); return; }
    if (identity.mode === "full_custom") {
      const conditions = [identity.draftId, identity.productId, identity.variantId, identity.modelId, identity.modelVersion,
        identity.appId, identity.environment, identity.owner.kind, identity.owner.id, identity.revision];
      const where = "id=? AND product_id=? AND variant_id=? AND model_id=? AND model_version=? AND app_id=? AND environment=? AND owner_kind=? AND owner_id=? AND revision=?";
      const draft = db.prepare(`SELECT order_artwork_manifest_json FROM customization_drafts WHERE ${where}`).get(...conditions) as { order_artwork_manifest_json: string | null } | undefined;
      if (!draft) throw changed();
      let manifestText = draft.order_artwork_manifest_json;
      if (!manifestText) {
        // Saved drafts from before manifest support have a local-only compatibility path.
        const legacy = db.prepare(`SELECT design_reference_json FROM customization_drafts WHERE ${where}`).get(...conditions) as { design_reference_json: string } | undefined;
        if (!legacy || Buffer.byteLength(legacy.design_reference_json) > MAX_DESIGN_DOCUMENT_BYTES) throw changed();
        const reference: unknown = JSON.parse(legacy.design_reference_json); if (!object(reference)) throw changed();
        manifestText = JSON.stringify(collectOrderArtworks(db, reference, identity.owner).manifest);
        if (db.prepare(`UPDATE customization_drafts SET order_artwork_manifest_json=? WHERE ${where}`).run(manifestText, ...conditions).changes !== 1) throw changed();
      }
      const manifest = manifestFrom(manifestText);
      if (identity.digest && identity.digest !== manifest.design_sha256) throw changed();
      const frozen = { ...identity, digest: manifest.design_sha256 };
      const copied = db.prepare(`INSERT INTO demo_order_item_designs(order_id,item_index,identity_json,design_reference_json,manifest_json,created_at)
        SELECT ?,?,?,design_reference_json,?,unixepoch('now') FROM customization_drafts WHERE ${where} AND order_artwork_manifest_json=?`)
        .run(orderId, index, JSON.stringify(frozen), manifestText, ...conditions, manifestText);
      if (copied.changes !== 1) throw changed();
      for (const artwork of manifest.artworks) for (const sourceId of artwork.source_ids) copyImage(db, orderId, index, sourceId, identity.owner, artwork);
    } else {
      if (!easy || easy.id !== identity.draftId || easy.digest !== identity.digest || easy.owner.kind !== identity.owner.kind || easy.owner.id !== identity.owner.id ||
        easy.productId !== identity.productId || easy.variantId !== identity.variantId || easy.modelId !== identity.modelId || easy.modelVersion !== identity.modelVersion ||
        easy.appId !== identity.appId || easy.environment !== identity.environment || easy.sourceVariantId !== identity.sourceVariantId || easy.workId !== identity.workId || easy.workRevision !== identity.workRevision) throw changed();
      const copied = db.prepare(`INSERT INTO demo_order_item_designs(order_id,item_index,identity_json,design_reference_json,created_at)
        SELECT ?,?,?,design_reference_json,unixepoch('now') FROM easy_customization_snapshots WHERE id=? AND product_id=? AND variant_id=?
        AND model_id=? AND model_version=? AND model_variant_id=? AND work_id=? AND work_revision=? AND app_id=? AND environment=?
        AND owner_kind=? AND owner_id=? AND design_digest=?`)
        .run(orderId, index, JSON.stringify(identity), identity.draftId, identity.productId, identity.variantId, identity.modelId, identity.modelVersion,
          identity.sourceVariantId, identity.workId!, identity.workRevision!, identity.appId, identity.environment, identity.owner.kind, identity.owner.id, identity.digest!);
      if (copied.changes !== 1) throw changed();
      let bytes = 0;
      for (const [id, image] of easy.artworks) {
        if (id !== image.id || !imageId(id)) throw changed();
        if (easy.artworks.size > 30) throw new PrintineApiError("The order item exceeds the 20 MB / 30 artwork limit.", 413);
        bytes += copyImage(db, orderId, index, id, image.owner ?? identity.owner);
        if (bytes > 20000000) throw new PrintineApiError("The order item exceeds the 20 MB / 30 artwork limit.", 413);
      }
    }
  });
}

function documentChunks(db: DatabaseSync, query: string, orderId: string, index: number): Iterable<Uint8Array> {
  const streaming = db as DatabaseSync & { textChunks?: (sql: string, ...bindings: unknown[]) => Iterable<Uint8Array> };
  if (streaming.textChunks) return streaming.textChunks(query, orderId, index);
  const row = db.prepare(query).get(orderId, index) as Record<string, string> | undefined;
  if (!row) throw new PrintineApiError("The order's frozen design is unavailable.", 409);
  return (function* () {
    const bytes = Buffer.from(Object.values(row)[0]);
    for (let offset = 0; offset < bytes.length; offset += 131072) yield bytes.subarray(offset, offset + 131072);
  })();
}

function privateRow(db: DatabaseSync, orderId: string, index: number): PrivateDesign {
  const row = db.prepare("SELECT identity_json,prepared_reference_json IS NOT NULL AS prepared,manifest_json,archive_reference_json FROM demo_order_item_designs WHERE order_id=? AND item_index=?")
    .get(orderId, index) as PrivateDesign | undefined;
  if (!row) throw new PrintineApiError("The order's frozen design is unavailable.", 409);
  return row;
}

async function readFrozenJson(db: DatabaseSync, orderId: string, index: number): Promise<Row> {
  const decoder = new TextDecoder("utf-8", { fatal: true }); let text = "", size = 0;
  for (const chunk of documentChunks(db, "SELECT design_reference_json FROM demo_order_item_designs WHERE order_id=? AND item_index=?", orderId, index)) {
    size += chunk.byteLength;
    if (size > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The frozen design exceeds the 32 MB document limit.", 422);
    text += decoder.decode(chunk, { stream: true });
  }
  text += decoder.decode(); const value: unknown = JSON.parse(text);
  if (!object(value)) throw changed();
  return value;
}

async function storedDocument(db: DatabaseSync, orderId: string, index: number, column: "design_reference_json" | "prepared_reference_json", digest: string): Promise<StoredDesignDocument> {
  const iterator = documentChunks(db, `SELECT ${column} FROM demo_order_item_designs WHERE order_id=? AND item_index=?`, orderId, index)[Symbol.iterator]();
  let byteLength = 0, compressedLength = 0;
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      try {
        const next = iterator.next();
        if (next.done) { if (!byteLength) throw changed(); controller.close(); return; }
        byteLength += next.value.byteLength;
        if (byteLength > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The frozen design exceeds the 32 MB document limit.", 422);
        controller.enqueue(next.value);
      } catch (cause) { iterator.return?.(); controller.error(cause); }
    },
    cancel() { iterator.return?.(); },
  });
  const gzip = new CompressionStream("gzip");
  const compressed = await new Response(source.pipeThrough({ readable: gzip.readable, writable: gzip.writable as WritableStream<Uint8Array> })
    .pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, controller) {
      compressedLength += chunk.byteLength;
      if (compressedLength > MAX_COMPRESSED_DESIGN_BYTES) throw new PrintineApiError("The compressed design exceeds Printine's 8 MB upload limit.", 422);
      controller.enqueue(chunk);
    } }))).blob();
  // The stream must settle before byteLength is captured in the returned value.
  return { compressed, designSha256: digest, byteLength };
}

async function prepareEasy(db: DatabaseSync, orderId: string, index: number, row: PrivateDesign, identity: FrozenDesignIdentity): Promise<PrivateDesign> {
  if (row.prepared && row.manifest_json) return row;
  const images = db.prepare("SELECT source_id,file_name,mime_type FROM demo_order_item_checkout_images WHERE order_id=? AND item_index=?").all(orderId, index) as { source_id: string; file_name: string; mime_type: string }[];
  const artworks = new Map<string, PreparedArtwork>(); let bytes = 0;
  for (const image of images) {
    const source = db.prepare("SELECT bytes FROM demo_order_item_checkout_images WHERE order_id=? AND item_index=? AND source_id=?").get(orderId, index, image.source_id) as { bytes: Uint8Array };
    bytes += source.bytes.byteLength;
    if (bytes > 20000000 || images.length > 30) throw changed();
    artworks.set(image.source_id, { id: image.source_id, file_name: image.file_name, mime_type: image.mime_type, bytes: source.bytes });
  }
  const easyIdentity: FrozenEasyOrderIdentity = { productId: identity.productId, variantId: identity.variantId, digest: identity.digest!, modelId: identity.modelId,
    modelVersion: identity.modelVersion, sourceVariantId: identity.sourceVariantId, workId: identity.workId!, workRevision: identity.workRevision!, appId: identity.appId, environment: identity.environment };
  const resolved = await resolveFrozenEasyOrderDesign(easyIdentity, await readFrozenJson(db, orderId, index), artworks);
  const { manifest, originals } = collectOrderArtworks(db, resolved.reference, identity.owner, resolved.artworks);
  const text = JSON.stringify(resolved.reference), manifestText = JSON.stringify(manifest);
  if (Buffer.byteLength(text) > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The frozen design exceeds the 32 MB document limit.", 422);
  manifestFrom(manifestText);
  return databaseTransaction(db, () => {
    const current = privateRow(db, orderId, index);
    if (!sameIdentity(JSON.parse(current.identity_json), identity)) throw changed();
    if (current.archive_reference_json || current.prepared && current.manifest_json) return current;
    const insert = db.prepare(`INSERT OR IGNORE INTO demo_order_item_checkout_images(order_id,item_index,source_id,owner_kind,owner_id,file_name,mime_type,bytes)
      VALUES(?,?,?,?,?,?,?,?)`);
    for (const original of originals.values()) for (const sourceId of original.source_ids) insert.run(orderId, index, sourceId, identity.owner.kind, identity.owner.id, original.file_name, original.mime_type, original.bytes);
    db.prepare("UPDATE demo_order_item_designs SET prepared_reference_json=?,manifest_json=? WHERE order_id=? AND item_index=?")
      .run(text, manifestText, orderId, index);
    return privateRow(db, orderId, index);
  });
}

function requireArchiveConnection(identity: { appId: string; environment: string }) {
  const connection = connectionStatus();
  if (!connection.connected || connection.appId !== identity.appId || connection.environment !== identity.environment || connection.environment !== "development" || !connection.scopes?.includes("orders:write"))
    throw new PrintineApiError("Reconnect the original Sandbox App with orders:write permission before archiving this order.", 409);
}

async function submitCheckoutArchive(manifest: Manifest, snapshot: () => Row | Promise<StoredDesignDocument>,
  original: (artwork: Artwork) => { mime_type: string; bytes: Uint8Array } | undefined,
  identity: { appId: string; environment: string }): Promise<CheckoutDesignReference> {
  const upload = (path: string, init: RequestInit) => {
    requireArchiveConnection(identity);
    return printineRequest(path, init);
  };
  const prepared = await prepareDesignDocuments({ items: [{ _design_snapshot_pending: { design_sha256: manifest.design_sha256 } }] },
    snapshot, upload);
  const documentReference = (prepared.items as Row[])[0].design_snapshot_reference as { asset_id: string; design_sha256: string };
  const base = `/v1/orders/design-assets/${manifest.design_sha256}`;
  const registered = await (await upload(base + "/artwork-manifest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(manifest) })).json() as { data?: { registered?: boolean } };
  if (registered.data?.registered !== true) throw new PrintineApiError("Printine could not verify the checkout artwork archive.", 502);
  for (const artwork of manifest.artworks) {
    // One original at a time; Full Custom never materializes its design AST.
    const source = original(artwork);
    if (!source || source.bytes.byteLength !== artwork.byte_length || source.mime_type !== artwork.mime_type || createHash("sha256").update(source.bytes).digest("hex") !== artwork.sha256) throw changed();
    const archived = await (await upload(base + "/artworks/" + artwork.sha256, { method: "PUT", headers: { "content-type": artwork.mime_type }, body: source.bytes as BodyInit })).json() as { data?: { archived?: boolean; sha256?: string } };
    if (archived.data?.archived !== true || archived.data.sha256 !== artwork.sha256) throw new PrintineApiError("Printine could not verify an original checkout artwork.", 502);
  }
  requireArchiveConnection(identity);
  return referenceFrom(JSON.stringify({ ...documentReference, artwork_archive_required: true }));
}

/** Archive the verified buyer document and originals while its public revision is still eligible. */
export async function archiveVerifiedEasyCheckoutDesign(design: PreparedEasyOrderDesign, owners: CustomizationOwner[]): Promise<CheckoutDesignReference> {
  const authorizedOwner = (value: CustomizationOwner) => owners.some(owner => owner.kind === value.kind && owner.id === value.id);
  if (!authorizedOwner(design.owner) || [...design.artworks.values()].some(original => !original.owner || !authorizedOwner(original.owner))) throw changed();
  const validateCurrentWork = async () => {
    requireArchiveConnection(design);
    const work = await (await printineRequest(`/v1/design-products/${encodeURIComponent(design.workId)}`)).json() as Row;
    if (work.id !== design.workId || work.revision !== design.workRevision || work.modelId !== design.modelId ||
      work.modelVersion !== design.modelVersion || work.mode !== "easy_customize" || !object(work.orderEligibility) || work.orderEligibility.eligible !== true) {
      throw new PrintineApiError("The approved design changed before checkout. Reopen the product and add it again.", 409);
    }
  };
  await validateCurrentWork();
  const resolved = await resolveFrozenEasyOrderDesign(design, design.reference, design.artworks);
  const { manifest, originals } = collectOrderArtworks(getDb(), resolved.reference, design.owner, resolved.artworks);
  const verified = manifestFrom(JSON.stringify(manifest));
  if (!verified.faces.some(face => face.has_design === true)) throw new PrintineApiError("The edited design has no printable content.", 409);
  const archive = await submitCheckoutArchive(verified, () => resolved.reference, artwork => originals.get(artwork.sha256), design);
  await validateCurrentWork();
  return archive;
}

/** Resume archives from previously accepted orders and Full Custom checkouts. */
export async function archiveCheckoutDesign(orderId: string, index: number): Promise<ArchiveReference> {
  const db = getDb(); let row = privateRow(db, orderId, index);
  if (row.archive_reference_json) return referenceFrom(row.archive_reference_json);
  const identity = JSON.parse(row.identity_json) as FrozenDesignIdentity; validateIdentity(identity, index);
  requireArchiveConnection(identity);
  if (identity.mode === "easy_customize") row = await prepareEasy(db, orderId, index, row, identity);
  if (row.archive_reference_json) return referenceFrom(row.archive_reference_json);
  if (!row.manifest_json) throw changed();
  const manifest = manifestFrom(row.manifest_json);
  const reference = await submitCheckoutArchive(manifest,
    () => storedDocument(db, orderId, index, identity.mode === "easy_customize" ? "prepared_reference_json" : "design_reference_json", manifest.design_sha256),
    artwork => db.prepare("SELECT mime_type,bytes FROM demo_order_item_checkout_images WHERE order_id=? AND item_index=? AND source_id=?")
      .get(orderId, index, artwork.source_ids[0]) as { mime_type: string; bytes: Uint8Array } | undefined,
    identity);
  return databaseTransaction(db, () => {
    const current = privateRow(db, orderId, index);
    if (!sameIdentity(JSON.parse(current.identity_json), identity)) throw changed();
    if (current.archive_reference_json) return referenceFrom(current.archive_reference_json);
    db.prepare("UPDATE demo_order_item_designs SET archive_reference_json=? WHERE order_id=? AND item_index=?").run(JSON.stringify(reference), orderId, index);
    return reference;
  });
}

/** Only an acknowledged fulfillment group can release its successfully archived attachments. */
export function releaseCheckoutDesigns(orderId: string, fulfillmentOrderId: string): number {
  const db = getDb();
  return databaseTransaction(db, () => {
    const acknowledged = db.prepare(`SELECT 1 FROM printine_order_requests r JOIN demo_fulfillment_orders f ON f.id=r.fulfillment_order_id
      WHERE r.order_id=? AND f.order_id=? AND f.id=? AND f.provider='printine' AND r.state='accepted'
      AND r.printine_order_id IS NOT NULL AND r.artwork_archived_at IS NOT NULL`).get(orderId, orderId, fulfillmentOrderId);
    if (!acknowledged) return 0;
    const indices = `SELECT d.item_index FROM demo_order_item_designs d JOIN demo_fulfillment_order_lines l ON l.item_index=d.item_index
      WHERE d.order_id=? AND l.fulfillment_order_id=? AND d.archive_reference_json IS NOT NULL`;
    db.prepare(`DELETE FROM demo_order_item_checkout_images WHERE order_id=? AND item_index IN (${indices})`).run(orderId, orderId, fulfillmentOrderId);
    return Number(db.prepare(`DELETE FROM demo_order_item_designs WHERE order_id=? AND item_index IN (${indices})`).run(orderId, orderId, fulfillmentOrderId).changes);
  });
}
