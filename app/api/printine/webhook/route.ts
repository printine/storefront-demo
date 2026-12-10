import { syncDesignedProduct } from "@/lib/server/products";
import { receiveWebhook } from "@/lib/server/printine-fulfillment";
import { PrintineApiError } from "@/lib/server/printine";
import { MAX_WEBHOOK_BYTES, recordWebhookBodyFailure } from "@/lib/server/webhook-logs";
import { error, json } from "@/lib/server/http";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const startedAt = Date.now();
  let raw: string;
  try {
    if (Number(request.headers.get("content-length")) > MAX_WEBHOOK_BYTES) throw new RangeError();
    const reader = request.body?.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_WEBHOOK_BYTES) { await reader.cancel(); throw new RangeError(); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
    }
    raw = Buffer.concat(chunks).toString("utf8");
  } catch (cause) {
    const tooLarge = cause instanceof RangeError;
    recordWebhookBodyFailure(tooLarge, startedAt);
    return error(tooLarge ? "Webhook payload exceeds 20 KB." : "The request body could not be read.", tooLarge ? 413 : 400);
  }
  try {
    const result = receiveWebhook(raw, request.headers.get("printine-signature") || "");
    if (result.product) {
      try { await syncDesignedProduct(result.product); }
      catch { return error("Product synchronization is unavailable. Retry the delivery.", 503); }
    }
    const { product, ...receipt } = result;
    void product;
    return json(receipt);
  }
  catch (cause) {
    return cause instanceof PrintineApiError ? error(cause.message, cause.status) : error("Webhook processing failed. Retry the delivery.", 500);
  }
}
