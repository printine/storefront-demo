import { createHash } from "node:crypto";
import { MAX_COMPRESSED_DESIGN_BYTES, MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { canonicalArtwork } from "./order-artworks";
import { PrintineApiError } from "./printine";
import type { StoredDesignDocument } from "./frozen-order-documents";

type Row = Record<string, unknown>;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const object = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const MAX_ORDER_CHARACTERS = 3_000_000;
const MAX_INLINE_CHARACTERS = 512_000;

/** Local staging only. Never send pending markers to the Gateway. */
export function stageDesignDocuments(payload: Row, frozenDigest?: (item: Row) => string) {
  const items = (payload.items as Row[]).map(item => ({ ...item }));
  const result = { ...payload, items };
  function reference(item: Row) {
    const snapshot = item.design_snapshot;
    if (!object(snapshot)) throw new PrintineApiError("The frozen design document is missing.", 422);
    const sha = frozenDigest ? frozenDigest(item) : hash(canonicalArtwork(snapshot));
    if (!/^[a-f0-9]{64}$/.test(sha)) throw new PrintineApiError("The frozen design digest is invalid.", 422);
    delete item.design_snapshot;
    item._design_snapshot_pending = { design_sha256: sha };
  }
  for (const item of items) {
    if (!object(item.design_snapshot)) throw new PrintineApiError("The frozen design document is missing.", 422);
    const encoded = JSON.stringify(item.design_snapshot);
    if (Buffer.byteLength(encoded) > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The frozen design exceeds the 32 MB document limit.", 422);
    if (encoded.length > MAX_INLINE_CHARACTERS) reference(item);
  }
  // Several valid inline documents can collectively exceed the legacy order limit.
  if (JSON.stringify(result).length > MAX_ORDER_CHARACTERS) {
    for (const item of items) if (item.design_snapshot) reference(item);
  }
  if (JSON.stringify(result).length > MAX_ORDER_CHARACTERS) throw new PrintineApiError("The order previews exceed Printine's Sandbox request limit.", 422);
  return result;
}

/** Upload the actual frozen order document, then replace only its pending marker. */
export async function prepareDesignDocuments(payload: Row, frozenSnapshot: (item: Row) => Row | Promise<StoredDesignDocument>,
  upload: (path: string, init: RequestInit) => Promise<Response>, persist?: (prepared: Row) => void) {
  const items = (payload.items as Row[]).map(item => ({ ...item }));
  for (const item of items) {
    if (!item._design_snapshot_pending) continue;
    const pending = item._design_snapshot_pending as Row;
    const source = await frozenSnapshot(item);
    const stored = source.compressed instanceof Blob ? source as StoredDesignDocument : null;
    const document = stored ? null : canonicalArtwork(source);
    const sha = stored ? stored.designSha256 : hash(document!), byteLength = stored ? stored.byteLength : Buffer.byteLength(document!);
    if (sha !== pending.design_sha256 || byteLength > MAX_DESIGN_DOCUMENT_BYTES)
      throw new PrintineApiError("The frozen order design no longer matches its staged digest.", 409);
    const body = stored ? stored.compressed : await new Response(new Blob([document!]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    if (body.size > MAX_COMPRESSED_DESIGN_BYTES) throw new PrintineApiError("The compressed design exceeds Printine's 8 MB upload limit.", 422);
    const envelope = await (await upload(`/v1/orders/design-assets/${sha}`, {
      method: "PUT", headers: { "content-type": "application/json", "content-encoding": "gzip" }, body,
    })).json() as { data?: Row };
    const receipt = envelope.data;
    if (!receipt || receipt.schema_version !== 1 || typeof receipt.asset_id !== "string" || !/^fda_[a-f0-9-]{36}$/.test(receipt.asset_id) ||
      receipt.design_sha256 !== sha || !Number.isSafeInteger(receipt.byte_length) || Number(receipt.byte_length) < 1 || Number(receipt.byte_length) > MAX_DESIGN_DOCUMENT_BYTES ||
      typeof receipt.file_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(receipt.file_sha256))
      throw new PrintineApiError("Printine returned an invalid frozen design receipt.", 502);
    // Equivalent JSON encodings can have different file bytes. The upstream
    // verified canonical digest identifies the frozen design's exact values.
    item.design_snapshot_reference = { asset_id: receipt.asset_id, design_sha256: sha };
    delete item._design_snapshot_pending;
    // A later line can fail independently. Retain this verified reference so retry
    // does not decode or upload already archived documents again.
    persist?.({ ...payload, items });
  }
  const prepared = { ...payload, items };
  if (JSON.stringify(prepared).length > MAX_ORDER_CHARACTERS) throw new PrintineApiError("This order exceeds Printine's Sandbox request limit.", 422);
  return prepared;
}
