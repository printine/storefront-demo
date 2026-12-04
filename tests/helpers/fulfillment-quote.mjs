// Synthetic P0.2 module-example amounts. No real policy, carrier, order or credentials.
export function unifiedQuote(now = Date.now()) {
  return {
    contract: "printine.fulfillment-quote.v2", pricing_contract_version: 2,
    quote_id: "usd-synthetic", quote_version: 3, order_version: 4,
    fc_quote_id: "fc-synthetic", fc_quote_snapshot_hash: "a".repeat(64), currency: "USD", source_currency: "CNY", tax_details_currency: "CNY",
    source_totals: { products_minor: 10000, shipping_sell_minor: 2500, duty_prepaid_minor: 900, handling_prepaid_minor: 360, payable_total_minor: 13760, known_payable_subtotal_minor: 13760 },
    totals: { products_minor: 1435, shipping_sell_minor: 359, duty_prepaid_minor: 126, handling_prepaid_minor: 50, other_minor: 176, payable_total_minor: 1970 },
    conversion: { id: "fx-synthetic", version: 1, base: "CNY", quote: "USD", base_rate_decimal: "0.14", buffer_bps: 250,
      buffer_applies_to: ["products", "shipping_sell"], buffer_exempt: ["duty_prepaid", "handling_prepaid"], rounding: "half_up_per_product_unit_and_fee_type_aggregate", expires_at: new Date(now + 86400000).toISOString() },
    parcel_tax_details: [{ parcel_id: "parcel-1", fees: [
      { fee_type: "duty", status: "complete", responsibility: "printine_prepaid", estimated_cny_minor: 900, prepaid_cny_minor: 900, liability_status: "complete", compliance_status: "complete", calculation_status: "complete", merchant_payable_status: "complete" },
      { fee_type: "customs_handling", status: "complete", responsibility: "printine_prepaid", estimated_cny_minor: 360, prepaid_cny_minor: 360, liability_status: "complete", compliance_status: "complete", calculation_status: "complete", merchant_payable_status: "complete" },
    ] }], published_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 3600000).toISOString(),
  };
}
export function includedQuote(now = Date.now()) {
  const q = unifiedQuote(now);
  for (const f of q.parcel_tax_details[0].fees) Object.assign(f, { responsibility: "included", estimated_cny_minor: null, prepaid_cny_minor: 0, calculation_status: "not_calculated" });
  Object.assign(q.source_totals, { duty_prepaid_minor: 0, handling_prepaid_minor: 0, payable_total_minor: 12500, known_payable_subtotal_minor: 12500 });
  Object.assign(q.totals, { duty_prepaid_minor: 0, handling_prepaid_minor: 0, other_minor: 0, payable_total_minor: 1794 });
  return q;
}
