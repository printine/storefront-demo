export const FULFILLMENT_QUOTE_CONTRACT = "printine.fulfillment-quote.v2" as const;
export type LegacyPaymentQuote = {
  contract?: never; pricing_contract_version?: never;
  quote_id: string; quote_version: number; currency: string; amount_minor: number;
  items: { item_id: string; quantity: number; unit_amount_minor: number }[];
  shipping_minor: number; other_minor: number;
};
// Local consumer projection of approved P0.2 McQuote/PublicFee; runtime validation is mandatory.
export type FulfillmentFee = {
  fee_type: "duty" | "customs_handling"; status: "complete" | "incomplete" | "not_applicable";
  responsibility: "included" | "printine_prepaid" | "recipient" | "not_applicable" | "unknown";
  estimated_cny_minor: number | null; prepaid_cny_minor: number | null;
  liability_status: "complete" | "incomplete"; compliance_status: "complete" | "incomplete";
  calculation_status: "complete" | "incomplete" | "not_calculated"; merchant_payable_status: "complete" | "incomplete";
};
export type UnifiedPaymentQuote = {
  contract: typeof FULFILLMENT_QUOTE_CONTRACT; pricing_contract_version: 2;
  quote_id: string; quote_version: number; order_version: number; fc_quote_id: string; fc_quote_snapshot_hash: string;
  currency: "USD"; source_currency: "CNY"; tax_details_currency: "CNY";
  source_totals: { products_minor: number; shipping_sell_minor: number; duty_prepaid_minor: number | null; handling_prepaid_minor: number | null; payable_total_minor: number | null; known_payable_subtotal_minor: number };
  totals: { products_minor: number; shipping_sell_minor: number; duty_prepaid_minor: number; handling_prepaid_minor: number; other_minor: number; payable_total_minor: number };
  conversion: { id: string; version: number; base: "CNY"; quote: "USD"; base_rate_decimal: string; buffer_bps: number;
    buffer_applies_to: ["products", "shipping_sell"]; buffer_exempt: ["duty_prepaid", "handling_prepaid"];
    rounding: "half_up_per_product_unit_and_fee_type_aggregate"; expires_at: string };
  parcel_tax_details: { parcel_id: string; fees: FulfillmentFee[] }[];
  published_at: string; expires_at: string;
};
export type PaymentQuote = LegacyPaymentQuote | UnifiedPaymentQuote;
export function isUnifiedPaymentQuote(quote: PaymentQuote): quote is UnifiedPaymentQuote { return quote.pricing_contract_version === 2; }
export function paymentQuoteAmount(quote: PaymentQuote) { return isUnifiedPaymentQuote(quote) ? quote.totals.payable_total_minor : quote.amount_minor; }
export type PaymentReview = {
  orderId: string; orderNo: string; fulfillmentOrderId: string; reference: string;
  intentId?: string; quote?: PaymentQuote; error?: string; resume?: true;
};
export type PaymentResult = { intentId: string; state: "succeeded" | "failed" | "unknown"; error?: string };
export function fulfillmentMoney(minor: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / 100);
}
