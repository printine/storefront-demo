// Additive business receipt fields; no editor data, secrets or production assets.
export type PrintineShipment = {
  id: string; sequence: number; status: "shipped" | "delivered" | "exception" | "voided";
  carrier: string; tracking_number: string; legacy?: boolean;
  items: { order_item_id: string; external_item_id: string | null; quantity: number }[];
};
export type PrintineShippingSummary = {
  status: "unshipped" | "partially_shipped" | "shipped" | "partially_delivered" | "delivered";
  total_quantity: number; shipped_quantity: number; delivered_quantity: number; remaining_quantity: number; shipment_count: number;
  original_quantity?: number; cancelled_quantity?: number;
};
const row = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function readPrintineShipments(receipt: unknown): PrintineShipment[] {
  const list = row(receipt).shipments;
  if (!Array.isArray(list)) return [];
  return list.flatMap(value => {
    const s = row(value);
    if (typeof s.id !== "string" || !Number.isSafeInteger(s.sequence) || Number(s.sequence) < 1 || !["shipped", "delivered", "exception", "voided"].includes(String(s.status)) || typeof s.carrier !== "string" || typeof s.tracking_number !== "string" || !Array.isArray(s.items)) return [];
    const items: PrintineShipment["items"] = [];
    for (const value of s.items) {
      const i = row(value);
      if (typeof i.order_item_id !== "string" || !Number.isSafeInteger(i.quantity) || Number(i.quantity) < 1 || !(i.external_item_id === null || typeof i.external_item_id === "string")) return [];
      items.push({ order_item_id: i.order_item_id, external_item_id: i.external_item_id, quantity: Number(i.quantity) });
    }
    return [{ id: s.id, sequence: Number(s.sequence), status: s.status as PrintineShipment["status"], carrier: s.carrier, tracking_number: s.tracking_number, legacy: s.legacy === true, items }];
  });
}
export function readPrintineShippingSummary(receipt: unknown): PrintineShippingSummary | null {
  const s = row(row(receipt).shipping_summary);
  if (!["unshipped", "partially_shipped", "shipped", "partially_delivered", "delivered"].includes(String(s.status)) || !["total_quantity", "shipped_quantity", "delivered_quantity", "remaining_quantity", "shipment_count"].every(k => Number.isSafeInteger(s[k]) && Number(s[k]) >= 0) || Number(s.shipped_quantity) + Number(s.remaining_quantity) !== s.total_quantity || Number(s.delivered_quantity) > Number(s.shipped_quantity)) return null;
  if ((s.original_quantity !== undefined || s.cancelled_quantity !== undefined) && (!Number.isSafeInteger(s.original_quantity) || !Number.isSafeInteger(s.cancelled_quantity) || Number(s.cancelled_quantity) < 0 || Number(s.original_quantity) !== Number(s.total_quantity) + Number(s.cancelled_quantity))) return null;
  return s as PrintineShippingSummary;
}
