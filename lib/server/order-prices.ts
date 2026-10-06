import { getDb } from "./db";
import { printineRequest } from "./printine";
type Row = Record<string, unknown>;
export function catalogPriceMinor(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const amount = BigInt(match[1]) * BigInt(100) + BigInt((match[2] || "").padEnd(2, "0"));
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}
/** Retail is the frozen shop order price; catalog quote is informational, not a charged price. */
export async function syncOrderItemPrices(orderId: string, remote: Row) {
  const row = getDb().prepare("SELECT items_json FROM demo_orders WHERE id=?").get(orderId) as { items_json: string } | undefined;
  if (!row) throw new Error("The frozen shop order is unavailable.");
  const source = JSON.parse(row.items_json) as { unitPrice: number; designSnapshot?: { modelId: string; modelVersion: number; sourceVariantId: string } }[];
  for (const item of (Array.isArray(remote.items) ? remote.items : []) as Row[]) {
    if (!/^\d+$/.test(String(item.external_item_id))) throw new Error("Invalid Printine price line.");
    const index = Number(item.external_item_id), line = source[index], design = line?.designSnapshot;
    if (!Number.isSafeInteger(index) || !design || item.model_id !== design.modelId || item.model_version !== design.modelVersion || item.source_variant_id !== design.sourceVariantId) throw new Error("Printine price line does not match the frozen shop order.");
    const current = item.pricing as Row | undefined;
    let quote = current?.developer_catalog_price || null;
    if (!quote) {
      try {
        const model = await (await printineRequest("/v1/models/" + encodeURIComponent(design.modelId))).json() as { id?: string; publishedVersion?: number; variants?: { id: string; salePrice?: unknown; saleCurrency?: string }[] };
        const variant = model.id === design.modelId && model.publishedVersion === design.modelVersion && Array.isArray(model.variants) ? model.variants.find(candidate => candidate.id === design.sourceVariantId) : undefined;
        const minor = catalogPriceMinor(variant?.salePrice);
        if (minor !== null && variant?.saleCurrency && /^[A-Z]{3}$/.test(variant.saleCurrency)) quote = { amount_minor: minor, currency: variant.saleCurrency, observed_at: new Date().toISOString() };
      } catch { /* Missing scope, unavailable catalog or version drift must not invent a quote. */ }
    } else {
      const saved = quote as Row;
      quote = { amount_minor: saved.amount_minor, currency: saved.currency, observed_at: saved.observed_at };
    }
    const retail = catalogPriceMinor(line.unitPrice);
    if (current?.merchant_unit_price && current.developer_catalog_price) continue;
    await printineRequest("/v1/orders/" + encodeURIComponent(String(remote.id)) + "/items/" + encodeURIComponent(String(item.id)) + "/commercial-snapshot", {
      method: "POST", headers: { "content-type": "application/json" },
      // This shop's order currency is USD; no CNY conversion or live retail lookup.
      body: JSON.stringify({ merchant_unit_price: retail === null ? null : { amount_minor: retail, currency: "USD" }, developer_catalog_price: quote }),
    });
  }
}
