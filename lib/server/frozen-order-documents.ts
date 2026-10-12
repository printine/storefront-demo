import type { DatabaseSync } from "node:sqlite";
import * as parserModule from "stream-json/core/parser.js";
import type { Token, TokenSource, TokenTransform } from "stream-json/core/parser.js";
import pick from "stream-json/core/filters/pick.js";
import ignore from "stream-json/core/filters/ignore.js";
import stringer from "stream-json/core/stringer.js";
import { none, isMany, getManyValues } from "stream-chain/core";
import { MAX_COMPRESSED_DESIGN_BYTES, MAX_DESIGN_DOCUMENT_BYTES } from "../design-payload";
import { getDb } from "./db";
import { ensureFrozenOrderArtworks } from "./order-artworks";
import { PrintineApiError } from "./printine";

type Row = Record<string, unknown>;
export type StoredDesignDocument = { compressed: Blob; designSha256: string; byteLength: number };
type StreamingDatabase = DatabaseSync & { textChunks?: (query: string, ...bindings: unknown[]) => Iterable<Uint8Array> };

function orderBytes(db: StreamingDatabase, orderId: string): Iterable<Uint8Array> {
  const query = "SELECT items_json FROM demo_orders WHERE id=?";
  if (db.textChunks) return db.textChunks(query, orderId);
  const row = db.prepare(query).get(orderId) as { items_json: string } | undefined;
  if (!row) throw new PrintineApiError("Order not found.", 404);
  // Local Node SQLite has no row-size limit; production uses the chunk iterator above.
  return (function* () {
    const bytes = Buffer.from(row.items_json);
    for (let offset = 0; offset < bytes.length; offset += 65536) yield bytes.subarray(offset, offset + 65536);
  })();
}

function* selectedOrderChunks(orderId: string, path: string, omit?: string | RegExp): Generator<Uint8Array> {
  const iterator = orderBytes(getDb(), orderId)[Symbol.iterator]();
  // jsonParser is the documented synchronous tokenizer; 3.7.0 omits its named
  // export from the declaration file. Feed decoded UTF-8 directly into it.
  type TextTokenizer = (input: string | typeof none) => ReturnType<TokenSource>;
  const tokenize = (parserModule as typeof parserModule & { jsonParser: (...args: Parameters<typeof parserModule.default>) => TextTokenizer })
    .jsonParser({ packKeys: true, streamKeys: false, packStrings: false, packNumbers: false });
  const filters: TokenTransform[] = [pick({ filter: path, maxDepth: 128 }), ...(omit ? [ignore({ filter: omit, maxDepth: 128 })] : [])];
  const stringify = stringer({ useKeyValues: true }), decoder = new TextDecoder("utf-8", { fatal: true }), encoder = new TextEncoder();
  let buffered = "";
  try {
    for (;;) {
      const outputChunks: Uint8Array[] = [];
      function output(token: Token, stage = 0) {
        if (stage < filters.length) {
          const result = filters[stage](token);
          if (result === none) return;
          if (isMany(result)) for (const child of getManyValues(result) as Token[]) output(child, stage + 1);
          else output(result as Token, stage + 1);
          return;
        }
        const text = stringify(token);
        if (text === none) return;
        // Preserve emoji pairs and unpaired UTF-16 units across chunk boundaries.
        buffered += text.replace(/[\uD800-\uDFFF]/g, unit => "\\u" + unit.charCodeAt(0).toString(16));
        if (buffered.length >= 65536) { outputChunks.push(encoder.encode(buffered)); buffered = ""; }
      }
        const next = iterator.next();
        const decoded = next.done ? decoder.decode() : decoder.decode(next.value, { stream: true });
        const tokens = tokenize(decoded);
        if (isMany(tokens)) for (const token of getManyValues(tokens) as Token[]) output(token);
        if (next.done) {
          const final = tokenize(none);
          if (isMany(final)) for (const token of getManyValues(final) as Token[]) output(token);
          // Structural filters reconstruct enclosing objects when flushed.
          for (let stage = 0; stage < filters.length; stage++) {
            const result = (filters[stage] as (token: Token | typeof none) => ReturnType<TokenTransform>)(none);
            if (isMany(result)) for (const token of getManyValues(result) as Token[]) output(token, stage + 1);
            else if (result !== none) output(result as Token, stage + 1);
          }
          if (buffered) outputChunks.push(encoder.encode(buffered));
        }
        yield* outputChunks;
        if (next.done) return;
      }
  } finally { iterator.return?.(); }
}

function selectedOrderJson(orderId: string, path: string, omit?: string) {
  const chunks = selectedOrderChunks(orderId, path, omit);
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel() { chunks.return(undefined); },
  });
}

function bounded(stream: ReadableStream<Uint8Array>, maximum: number, count?: (size: number) => void) {
  let size = 0;
  return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.length;
      if (size > maximum) throw new PrintineApiError("The frozen design exceeds its document upload limit.", 422);
      count?.(size); controller.enqueue(chunk);
    },
    flush() { if (!size) throw new PrintineApiError("The frozen design document is missing.", 422); },
  }));
}

/** Select only line metadata; other lines and their vector geometry are never assembled. */
export function frozenOrderItemMetadataSync(orderId: string, index: number): Row {
  if (!Number.isSafeInteger(index) || index < 0) throw new PrintineApiError("Invalid order item.", 422);
  const decoder = new TextDecoder("utf-8", { fatal: true }); let text = "", bytes = 0;
  for (const chunk of selectedOrderChunks(orderId, String(index), "designSnapshot.designReference")) {
    bytes += chunk.byteLength;
    if (bytes > 65536) throw new PrintineApiError("The frozen order item metadata is too large.", 422);
    text += decoder.decode(chunk, { stream: true });
  }
  text += decoder.decode();
  if (!bytes) throw new PrintineApiError("The frozen order item is missing.", 422);
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PrintineApiError("Invalid frozen order item.", 422);
  return value as Row;
}

export async function frozenOrderItemMetadata(orderId: string, index: number): Promise<Row> {
  return frozenOrderItemMetadataSync(orderId, index);
}

/** One bounded scan for order views and price sync; no private geometry is assembled. */
export function frozenOrderItemsMetadata(orderId: string): Row[] {
  const decoder = new TextDecoder("utf-8", { fatal: true }); let text = "", bytes = 0;
  for (const chunk of selectedOrderChunks(orderId, "", /^\d+\.designSnapshot\.designReference$/)) {
    bytes += chunk.byteLength;
    if (bytes > 1024 * 1024) throw new PrintineApiError("The frozen order metadata is too large.", 422);
    text += decoder.decode(chunk, { stream: true });
  }
  text += decoder.decode();
  if (!bytes) throw new PrintineApiError("The frozen order document is missing.", 422);
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value) || value.some(item => !item || typeof item !== "object" || Array.isArray(item)))
    throw new PrintineApiError("Invalid frozen order items.", 422);
  return value as Row[];
}

/** Synchronous checkout staging retains only a bounded legacy inline design. */
export function frozenOrderDesignInfo(orderId: string, index: number): { inlineDesign: Row | null; designSha256: string } {
  if (!Number.isSafeInteger(index) || index < 0) throw new PrintineApiError("Invalid order item.", 422);
  const decoder = new TextDecoder("utf-8", { fatal: true }); let text: string | null = "", size = 0, first = "";
  for (const chunk of selectedOrderChunks(orderId, `${index}.designSnapshot.designReference`)) {
    size += chunk.byteLength;
    if (size > MAX_DESIGN_DOCUMENT_BYTES) throw new PrintineApiError("The frozen design exceeds the 32 MB document limit.", 422);
    const piece = decoder.decode(chunk, { stream: true });
    if (!first) first = piece.trimStart().charAt(0);
    if (text !== null) { text += piece; if (text.length > 512000) text = null; }
  }
  const tail = decoder.decode();
  if (text !== null) { text += tail; if (text.length > 512000) text = null; }
  if (!size || first !== "{") throw new PrintineApiError("The frozen design document is missing.", 422);
  const designSha256 = String(ensureFrozenOrderArtworks(orderId, index).design_sha256);
  if (!/^[a-f0-9]{64}$/.test(designSha256)) throw new PrintineApiError("The frozen design digest is invalid.", 422);
  return { inlineDesign: text === null ? null : JSON.parse(text) as Row, designSha256 };
}

/** Keep the exact frozen JSON values; the Gateway verifies its canonical digest. */
export async function frozenOrderDesignDocument(orderId: string, index: number, appId: string, environment: string): Promise<StoredDesignDocument> {
  const item = await frozenOrderItemMetadata(orderId, index);
  const source = item.designSnapshot as Row | undefined;
  if (!source || source.appId !== appId || source.environment !== environment)
    throw new PrintineApiError("The frozen design belongs to another App or environment.", 409);
  const manifest = ensureFrozenOrderArtworks(orderId, index);
  const designSha256 = String(manifest.design_sha256);
  if (!/^[a-f0-9]{64}$/.test(designSha256)) throw new PrintineApiError("The frozen design digest is invalid.", 422);
  let byteLength = 0;
  const document = bounded(selectedOrderJson(orderId, `${index}.designSnapshot.designReference`), MAX_DESIGN_DOCUMENT_BYTES, size => { byteLength = size; });
  const gzip = new CompressionStream("gzip");
  const compressed = await new Response(bounded(document.pipeThrough({ readable: gzip.readable, writable: gzip.writable as WritableStream<Uint8Array> }), MAX_COMPRESSED_DESIGN_BYTES)).blob();
  return { compressed, designSha256, byteLength };
}
