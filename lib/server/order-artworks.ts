import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "../customization-images";
import type { CustomizationOwner } from "./customization-drafts";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
type Row = Record<string, unknown>;
type Original = { sha256: string; source_ids: string[]; file_name: string; mime_type: string; byte_length: number; bytes: Uint8Array };
export type PreparedArtwork = { id: string; file_name: string; mime_type: string; bytes: Uint8Array };
const record = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export function canonicalArtwork(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalArtwork).join(",") + "]";
  if (record(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalArtwork(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
/** Same canonical digest without building a second full copy of a vector document. */
export function artworkDigest(value: unknown): string {
  const hash = createHash("sha256"); let buffered = "";
  function write(text: string) {
    buffered += text;
    if (buffered.length >= 65536) { hash.update(buffered); buffered = ""; }
  }
  function visit(node: unknown) {
    if (Array.isArray(node)) {
      write("["); node.forEach((child, index) => { if (index) write(","); visit(child); }); write("]");
    } else if (record(node)) {
      write("{"); Object.keys(node).sort().forEach((key, index) => { if (index) write(","); write(JSON.stringify(key) + ":"); visit(node[key]); }); write("}");
    } else write(JSON.stringify(node));
  }
  visit(value); if (buffered) hash.update(buffered);
  return hash.digest("hex");
}
function imageIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (Array.isArray(value)) { value.forEach(child => imageIds(child, ids)); return ids; }
  if (!record(value)) return ids;
  if (String(value.type).toLowerCase() === "image") {
    const source = value.originSrc || value.src;
    if (typeof source !== "string") throw new Error("A design image has no original source. Reopen the editor.");
    let path: string;
    try { path = new URL(source, "https://storefront.invalid").pathname; } catch { throw new Error("Invalid design image source."); }
    const id = /^\/api\/store\/customization-images\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (!id) throw new Error("An original artwork is not in this store's private image library. Upload it again before checkout.");
    ids.add(id);
  }
  // Includes nested Fabric groups and background images; retains all geometry in the snapshot.
  if (Array.isArray(value.objects)) imageIds(value.objects, ids);
  if (value.backgroundImage) imageIds(value.backgroundImage, ids);
  return ids;
}
export function freezeOrderArtworks(db: DatabaseSync, orderId: string, index: number, snapshot: Row, owner: CustomizationOwner,
  approvedArtworks: ReadonlyMap<string, PreparedArtwork> = new Map()) {
  const existing = db.prepare("SELECT manifest_json FROM demo_order_item_artwork_manifests WHERE order_id=? AND item_index=?").get(orderId, index) as { manifest_json: string } | undefined;
  if (existing) return JSON.parse(existing.manifest_json) as Row;
  const { manifest, originals } = collectOrderArtworks(db, snapshot, owner, approvedArtworks);
  db.prepare("INSERT INTO demo_order_item_artwork_manifests(order_id,item_index,manifest_json) VALUES(?,?,?)").run(orderId, index, JSON.stringify(manifest));
  const insert = db.prepare("INSERT INTO demo_order_item_artworks(order_id,item_index,sha256,mime_type,bytes) VALUES(?,?,?,?,?)");
  for (const original of originals.values()) insert.run(orderId, index, original.sha256, original.mime_type, original.bytes);
  return manifest;
}
/** Resolve customer-owned or approved artwork only during checkout preparation. */
export function collectOrderArtworks(db: DatabaseSync, snapshot: Row, owner: CustomizationOwner,
  approvedArtworks: ReadonlyMap<string, PreparedArtwork> = new Map()) {
  const data = record(snapshot.design_data) ? snapshot.design_data : {};
  const originals = new Map<string, Original>(), idsByFace = new Map<string, string[]>();
  const find = db.prepare("SELECT id,file_name,mime_type,bytes FROM customization_images WHERE id=? AND owner_kind=? AND owner_id=?");
  for (const [faceId, layout] of Object.entries(data)) {
    const hashes: string[] = [];
    for (const sourceId of imageIds(layout)) {
      const source = approvedArtworks.get(sourceId) ?? find.get(sourceId, owner.kind, owner.id) as PreparedArtwork | undefined;
      if (!source) throw new Error("An original artwork is missing or not owned by this design's customer. Restore it before checkout.");
      if (!source.bytes.length || source.bytes.length > MAX_CUSTOMIZATION_IMAGE_BYTES) throw new Error("An original artwork exceeds the 10 MB file limit.");
      const sha256 = createHash("sha256").update(source.bytes).digest("hex");
      const previous = originals.get(sha256);
      const sourceIds = [...new Set([...(previous?.source_ids || []), source.id])];
      originals.set(sha256, { sha256, source_ids: sourceIds, file_name: previous?.file_name || source.file_name, mime_type: source.mime_type, byte_length: source.bytes.length, bytes: source.bytes });
      if (!hashes.includes(sha256)) hashes.push(sha256);
    }
    idsByFace.set(faceId, hashes);
  }
  if (originals.size > 30 || [...originals.values()].reduce((total, source) => total + source.byte_length, 0) > 20000000) throw new Error("The order item exceeds the 20 MB / 30 original artworks limit.");
  const areas = Array.isArray(snapshot.print_areas) ? snapshot.print_areas.filter(record) : [];
  const faceIds = [...new Set([...areas.map(area => String(area.id)), ...Object.keys(data)])];
  if (!faceIds.length || faceIds.length > 30) throw new Error("The design has no valid printable faces.");
  const manifest = {
    schema_version: 1, design_sha256: artworkDigest(snapshot),
    faces: faceIds.map(id => {
      const area = areas.find(candidate => candidate.id === id), layout = record(data[id]) ? data[id] : {};
      const objects = Array.isArray(layout.objects) ? layout.objects : [];
      const hasDesign = objects.length > 0 || Boolean(layout.backgroundImage) || [layout.background, layout.color]
        .some(color => typeof color === "string" && !["", "transparent"].includes(color));
      return { placement_id: id, name: String(area?.name || area?.code || id),
        width_mm: typeof area?.widthMm === "number" ? area.widthMm : null,
        height_mm: typeof area?.heightMm === "number" ? area.heightMm : null,
        has_design: hasDesign, artwork_ids: idsByFace.get(id) || [] };
    }),
    artworks: [...originals.values()].map(({ bytes, ...metadata }) => { void bytes; return metadata; }),
  };
  return { manifest, originals };
}
/** Legacy recovery uses the original frozen order design and its draft owner, never a later draft's design. */
export function ensureFrozenOrderArtworks(orderId: string, index: number) {
  const db = getDb();
  const existing = db.prepare("SELECT manifest_json FROM demo_order_item_artwork_manifests WHERE order_id=? AND item_index=?").get(orderId, index) as { manifest_json: string } | undefined;
  if (existing) return JSON.parse(existing.manifest_json) as Row;
  const order = db.prepare("SELECT items_json FROM demo_orders WHERE id=?").get(orderId) as { items_json: string } | undefined;
  const item = order ? (JSON.parse(order.items_json) as { designSnapshot?: { draftId?: string; designReference?: Row } }[])[index] : null;
  if (!item?.designSnapshot?.draftId || !item.designSnapshot.designReference) throw new Error("This historical order has no recoverable artwork owner.");
  const reference = item.designSnapshot.designReference;
  const owner = db.prepare("SELECT owner_kind AS kind,owner_id AS id FROM customization_drafts WHERE id=?").get(item.designSnapshot.draftId) as CustomizationOwner | undefined;
  if (!owner) throw new Error("The original design owner is unavailable; historical artworks cannot be guessed.");
  return databaseTransaction(db, () => {
    const result = freezeOrderArtworks(db, orderId, index, reference, owner);
    return result;
  });
}
