export type PaymentQuote = {
  quote_id: string; quote_version: number; currency: string; amount_minor: number;
  items: { item_id: string; quantity: number; unit_amount_minor: number }[];
  shipping_minor: number; other_minor: number;
};
export type PaymentReview = {
  orderId: string; orderNo: string; fulfillmentOrderId: string; reference: string;
  intentId?: string; quote?: PaymentQuote; error?: string; resume?: true;
};
export type PaymentResult = { intentId: string; state: "succeeded" | "failed" | "unknown"; error?: string };
export function fulfillmentMoney(minor: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
}
