import { getDb } from "./db";

export function orderPreviewResponse(orderId: string, itemIndex: number): Response {
  if (!Number.isInteger(itemIndex) || itemIndex < 0 || itemIndex >= 50) return new Response(null, { status: 404 });
  const preview = getDb().prepare("SELECT mime_type, bytes FROM demo_order_item_previews WHERE order_id = ? AND item_index = ?")
    .get(orderId, itemIndex) as { mime_type: string; bytes: Uint8Array } | undefined;
  if (!preview) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(preview.bytes), { headers: {
    "Content-Type": preview.mime_type,
    "Content-Length": String(preview.bytes.byteLength),
    "Content-Disposition": "inline",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
