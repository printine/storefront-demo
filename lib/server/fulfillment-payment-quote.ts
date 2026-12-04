import { FULFILLMENT_QUOTE_CONTRACT, isUnifiedPaymentQuote, paymentQuoteAmount, type PaymentQuote } from "../printine-payments";

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const minor = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 9_000_000_000_000;
const legacyMinor = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const version = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 150;
const keys = (v: Row, expected: string) => Object.keys(v).length === expected.split(" ").length && expected.split(" ").every(k => Object.hasOwn(v, k));
const sum = (v: number[]) => { const n = v.reduce((a, b) => a + b, 0); return minor(n) ? n : NaN; };
const arrayEquals = (v: unknown, values: string[]) => Array.isArray(v) && v.length === values.length && v.every((x, i) => x === values[i]);
export function quoteTime(v: unknown): number {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) ? Date.parse(v) : NaN;
}
export function canonicalPaymentQuote(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalPaymentQuote).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalPaymentQuote(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
/** Validate the full payable MC projection, never a public transport estimate. No pricing is performed here. */
export function validPaymentQuote(v: unknown): v is PaymentQuote {
  if (!object(v)) return false;
  if (!Object.hasOwn(v, "contract") && !Object.hasOwn(v, "pricing_contract_version")) {
    // Preserve the original reader for frozen legacy/inflight records, including harmless extra metadata.
    if (typeof v.quote_id !== "string" || !v.quote_id || !version(v.quote_version) ||
      typeof v.currency !== "string" || !/^[A-Z]{3}$/.test(v.currency) || !legacyMinor(v.amount_minor) || !legacyMinor(v.shipping_minor) || !legacyMinor(v.other_minor) ||
      !Array.isArray(v.items) || !v.items.length || v.items.length > 10) return false;
    const amounts = [v.shipping_minor, v.other_minor];
    for (const item of v.items) {
      if (!object(item) || typeof item.item_id !== "string" || !item.item_id || !version(item.quantity) || !legacyMinor(item.unit_amount_minor) || !legacyMinor(item.quantity * item.unit_amount_minor)) return false;
      amounts.push(item.quantity * item.unit_amount_minor);
    }
    const total = amounts.reduce((a, b) => a + b, 0);
    return Number.isSafeInteger(total) && total === v.amount_minor;
  }
  if (!keys(v, "contract pricing_contract_version quote_id quote_version order_version fc_quote_id fc_quote_snapshot_hash currency source_currency source_totals totals conversion tax_details_currency parcel_tax_details published_at expires_at") ||
    v.contract !== FULFILLMENT_QUOTE_CONTRACT || v.pricing_contract_version !== 2 || !id(v.quote_id) || !version(v.quote_version) || !version(v.order_version) ||
    !id(v.fc_quote_id) || typeof v.fc_quote_snapshot_hash !== "string" || !/^[a-f0-9]{64}$/.test(v.fc_quote_snapshot_hash) ||
    v.currency !== "USD" || v.source_currency !== "CNY" || v.tax_details_currency !== "CNY") return false;
  const usd = v.totals, cny = v.source_totals, fx = v.conversion;
  if (!object(usd) || !keys(usd, "products_minor shipping_sell_minor duty_prepaid_minor handling_prepaid_minor other_minor payable_total_minor") || !Object.values(usd).every(minor) ||
    !object(cny) || !keys(cny, "products_minor shipping_sell_minor duty_prepaid_minor handling_prepaid_minor payable_total_minor known_payable_subtotal_minor") || !Object.values(cny).every(minor)) return false;
  if (sum([usd.duty_prepaid_minor, usd.handling_prepaid_minor] as number[]) !== usd.other_minor ||
    sum([usd.products_minor, usd.shipping_sell_minor, usd.other_minor] as number[]) !== usd.payable_total_minor ||
    sum([cny.products_minor, cny.shipping_sell_minor, cny.duty_prepaid_minor, cny.handling_prepaid_minor] as number[]) !== cny.payable_total_minor || cny.known_payable_subtotal_minor !== cny.payable_total_minor) return false;
  if (!object(fx) || !keys(fx, "id version base quote base_rate_decimal buffer_bps buffer_applies_to buffer_exempt rounding expires_at") || !id(fx.id) || !version(fx.version) || fx.base !== "CNY" || fx.quote !== "USD" ||
    typeof fx.base_rate_decimal !== "string" || !/^[0-9]+(?:\.[0-9]{1,8})?$/.test(fx.base_rate_decimal) || !Number.isFinite(Number(fx.base_rate_decimal)) || Number(fx.base_rate_decimal) <= 0 ||
    !Number.isSafeInteger(fx.buffer_bps) || Number(fx.buffer_bps) < 0 || Number(fx.buffer_bps) > 10000 || !arrayEquals(fx.buffer_applies_to, ["products", "shipping_sell"]) ||
    !arrayEquals(fx.buffer_exempt, ["duty_prepaid", "handling_prepaid"]) || fx.rounding !== "half_up_per_product_unit_and_fee_type_aggregate") return false;
  const published = quoteTime(v.published_at), expires = quoteTime(v.expires_at), fxExpiry = quoteTime(fx.expires_at);
  if (![published, expires, fxExpiry].every(Number.isFinite) || expires <= published || expires > fxExpiry) return false;
  if (!Array.isArray(v.parcel_tax_details) || !v.parcel_tax_details.length) return false;
  const parcels = new Set<string>(), duty: number[] = [], handling: number[] = [];
  for (const p of v.parcel_tax_details) {
    if (!object(p) || !keys(p, "parcel_id fees") || !id(p.parcel_id) || parcels.has(p.parcel_id) || !Array.isArray(p.fees) || p.fees.length !== 2) return false;
    parcels.add(p.parcel_id); const types = new Set();
    for (const f of p.fees) {
      if (!object(f) || !keys(f, "fee_type status responsibility estimated_cny_minor prepaid_cny_minor liability_status compliance_status calculation_status merchant_payable_status") ||
        !["duty", "customs_handling"].includes(String(f.fee_type)) || types.has(f.fee_type) || !["complete", "not_applicable"].includes(String(f.status)) ||
        f.liability_status !== "complete" || f.compliance_status !== "complete" || f.merchant_payable_status !== "complete" || !minor(f.prepaid_cny_minor)) return false;
      types.add(f.fee_type);
      const calculated = minor(f.estimated_cny_minor) && f.calculation_status === "complete";
      if (f.responsibility === "included") {
        if (f.status !== "complete" || f.prepaid_cny_minor !== 0 || !(calculated || (f.estimated_cny_minor === null && f.calculation_status === "not_calculated"))) return false;
      } else if (f.responsibility === "printine_prepaid") {
        if (f.status !== "complete" || !calculated || f.estimated_cny_minor !== f.prepaid_cny_minor) return false;
      } else if (f.responsibility === "recipient") {
        if (f.status !== "complete" || !calculated || f.prepaid_cny_minor !== 0) return false;
      } else if (f.responsibility === "not_applicable") {
        if (f.status !== "not_applicable" || f.prepaid_cny_minor !== 0 || !calculated || f.estimated_cny_minor !== 0) return false;
      } else return false;
      (f.fee_type === "duty" ? duty : handling).push(f.prepaid_cny_minor);
    }
  }
  return sum(duty) === cny.duty_prepaid_minor && sum(handling) === cny.handling_prepaid_minor &&
    (cny.duty_prepaid_minor !== 0 || usd.duty_prepaid_minor === 0) && (cny.handling_prepaid_minor !== 0 || usd.handling_prepaid_minor === 0);
}
export function paymentBodyForQuote(quote: PaymentQuote, orderVersion: number, requestKey: string) {
  return isUnifiedPaymentQuote(quote) ? { contract: quote.contract, pricing_contract_version: 2, request_key: requestKey, quote_id: quote.quote_id,
    quote_version: quote.quote_version, order_version: orderVersion, fc_quote_id: quote.fc_quote_id, quote_snapshot_hash: quote.fc_quote_snapshot_hash,
    amount_minor: paymentQuoteAmount(quote), currency: quote.currency, accepted_quote: true } :
    { request_key: requestKey, quote_id: quote.quote_id, expected_version: quote.quote_version, expected_order_version: orderVersion, currency: quote.currency, amount_minor: quote.amount_minor };
}
export function frozenPaymentMatches(quote: PaymentQuote, payload: Row, orderVersion: number): boolean {
  return typeof payload.request_key === "string" && payload.request_key.length >= 8 && payload.request_key.length <= 100 &&
    (!isUnifiedPaymentQuote(quote) || quote.order_version === orderVersion) &&
    canonicalPaymentQuote(payload) === canonicalPaymentQuote(paymentBodyForQuote(quote, orderVersion, payload.request_key));
}
