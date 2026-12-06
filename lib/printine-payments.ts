export const FULFILLMENT_QUOTE_CONTRACT = "printine.fulfillment-quote.v2" as const;
export type LegacyPaymentQuote = {
  contract?: never; pricing_contract_version?: never;
  quote_id: string; quote_version: number; currency: string; amount_minor: number;
  items: { item_id: string; quantity: number; unit_amount_minor: number }[];
  shipping_minor: number; other_minor: number; expires_at?: string | null;
};
// Payable FC PublicQuote projection for the existing Developer Key Gateway path.
// Nullable/incomplete previews are not payment quotes. Runtime validation is mandatory.
export type FulfillmentFee = {
  fee_type: "duty" | "customs_handling"; status: "complete" | "incomplete" | "not_applicable";
  responsibility: "included" | "printine_prepaid" | "recipient" | "not_applicable" | "unknown";
  estimated_cny_minor: number | null; prepaid_cny_minor: number | null;
  liability_status: "complete" | "incomplete"; compliance_status: "complete" | "incomplete";
  calculation_status: "complete" | "incomplete" | "not_calculated"; merchant_payable_status: "complete" | "incomplete";
};
export type UnifiedPaymentQuote = {
  contract: typeof FULFILLMENT_QUOTE_CONTRACT; pricing_contract_version: 2;
  quote_id: string; quote_version: number; order_id: string; order_version: number; quote_snapshot_hash: string; plan_hash: string;
  currency: "CNY"; scope: "fulfillment"; coverage: ["customs_duty", "customs_handling"]; excluded_domains: ["vat", "ioss_filing"];
  product_lines: { order_item_id: string; quantity: number; unit_amount_minor: number }[];
  totals: { products_minor: number; shipping_sell_minor: number; duty_prepaid_minor: number; handling_prepaid_minor: number; payable_total_minor: number; known_payable_subtotal_minor: number };
  parcels: { parcel_id: string; service_id: string; shipping_sell_minor: number; fees: FulfillmentFee[] }[];
  completeness: Record<"parcel_plan" | "products" | "customs" | "transport" | "duty" | "handling" | "overall" | "liability" | "calculation" | "merchant_payable" | "compliance", "complete" | "incomplete" | "not_calculated">;
  issues: { code: string; parcel_id: string | null; order_item_id: string | null; fee_type: "duty" | "customs_handling" | null; blocking: boolean }[];
  quoted_at: string; published_at: string; expires_at: string; expiry_kind: "frozen";
  validity_policy: { id: string; version: number; ttl_seconds: number; preview_token_seconds: 300; known_rule_deadline: string | null };
};
export type PaymentQuote = LegacyPaymentQuote | UnifiedPaymentQuote;
export function isUnifiedPaymentQuote(quote: PaymentQuote): quote is UnifiedPaymentQuote { return quote.pricing_contract_version === 2; }
export function paymentQuoteAmount(quote: PaymentQuote) { return isUnifiedPaymentQuote(quote) ? quote.totals.payable_total_minor : quote.amount_minor; }
export type PaymentReview = {
  orderId: string; orderNo: string; fulfillmentOrderId: string; reference: string;
  intentId?: string; quote?: PaymentQuote; error?: string; resume?: true; expiredQuoteId?: string;
};
export type PaymentResult = { intentId: string; state: "succeeded" | "failed" | "unknown"; error?: string };
export function fulfillmentMoney(minor: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
}
