import { createHash } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { imageMime } from "./catalog-image";
import { previewForDraftRevision } from "./customization-previews";
import { readEasyCartPreview } from "./easy-cart-snapshots";
import type { CustomizationOwner } from "./customization-drafts";
import { ORDER_PREVIEW_TARGET_BYTES, MAX_FULFILLMENT_PREVIEW_BYTES } from "../order-preview-limits";
export type OrderPreviewMode = "full_custom" | "easy_customize";
type Preview = { bytes: Uint8Array; mimeType: string };
type Row = { source_sha256: string; mime_type: string; bytes: Uint8Array };
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const table = (mode: OrderPreviewMode) => mode === "full_custom" ? "customization_order_previews" : "easy_cart_order_previews";
export class OrderPreviewError extends Error { constructor(message: string, public status = 409, public code?: string) { super(message); } }
export class OrderPreviewRequired extends OrderPreviewError {
  constructor() { super("Your order preview needs preparing. Refresh checkout and try again.", 409, "CHECKOUT_PREVIEW_REQUIRED"); }
}
function original(mode: OrderPreviewMode, id: string, revision: number, owners: CustomizationOwner[]): Preview {
  if (!Number.isSafeInteger(revision) || mode === "full_custom" && revision < 2 || mode === "easy_customize" && revision !== 1) throw new OrderPreviewError("Design preview not found.", 404);
  const preview = mode === "full_custom" ? owners.map(owner => previewForDraftRevision(owner, id, revision)).find(Boolean) : readEasyCartPreview(id, owners);
  if (!preview) throw new OrderPreviewError("Design preview not found.", 404);
  return { bytes: preview.bytes, mimeType: "mimeType" in preview ? preview.mimeType : preview.mime_type };
}
function cached(mode: OrderPreviewMode, id: string, revision: number, source: Preview) {
  const row = getDb().prepare(`SELECT source_sha256,mime_type,bytes FROM ${table(mode)} WHERE design_id=? AND revision=?`).get(id, revision) as Row | undefined;
  return row && row.source_sha256 === digest(source.bytes) && row.bytes.byteLength >= 32 && row.bytes.byteLength <= ORDER_PREVIEW_TARGET_BYTES &&
    ["image/png", "image/webp"].includes(row.mime_type) && imageMime(row.bytes) === row.mime_type ? { bytes: row.bytes, mimeType: row.mime_type } : null;
}
export function orderPreviewStatus(mode: OrderPreviewMode, id: string, revision: number, owners: CustomizationOwner[]) {
  const source = original(mode, id, revision, owners), ready = source.bytes.byteLength <= ORDER_PREVIEW_TARGET_BYTES || Boolean(cached(mode, id, revision, source));
  return { ready, sourceSha256: ready ? null : digest(source.bytes) };
}
export function saveOrderPreview(mode: OrderPreviewMode, id: string, revision: number, owners: CustomizationOwner[], sourceSha: string, bytes: Uint8Array, mime: string) {
  if (!/^[a-f0-9]{64}$/.test(sourceSha) || bytes.byteLength < 32 || bytes.byteLength > ORDER_PREVIEW_TARGET_BYTES || !["image/png", "image/webp"].includes(mime) || imageMime(bytes) !== mime)
    throw new OrderPreviewError("Upload a valid PNG or WebP order preview.", 422);
  return databaseTransaction(getDb(), () => {
    const source = original(mode, id, revision, owners);
    if (digest(source.bytes) !== sourceSha) throw new OrderPreviewError("The saved preview changed. Reload your bag and try again.");
    getDb().prepare(`INSERT OR IGNORE INTO ${table(mode)}(design_id,revision,source_sha256,mime_type,bytes,created_at) VALUES(?,?,?,?,?,?)`)
      .run(id, revision, sourceSha, mime, bytes, Math.floor(Date.now() / 1000));
    if (!cached(mode, id, revision, source)) throw new OrderPreviewError("The saved preview changed. Reload your bag and try again.");
    return { ready: true };
  });
}
/** Only called after checkout validates the exact owner, product, variant and revision. */
export function checkoutOrderPreview(mode: OrderPreviewMode, id: string, revision: number, source: Preview): Preview {
  const prepared = cached(mode, id, revision, source);
  if (prepared) return prepared;
  if (source.bytes.byteLength > MAX_FULFILLMENT_PREVIEW_BYTES) throw new OrderPreviewRequired();
  return source;
}
