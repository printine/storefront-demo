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
const hash = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const uuid = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
export function quoteTime(v: unknown): number {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)) return NaN;
  const stamp = Date.parse(v);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().replace(".000Z", "Z") === v.replace(".000Z", "Z") ? stamp : NaN;
}
export function canonicalPaymentQuote(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalPaymentQuote).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalPaymentQuote(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
/** Validate a payable frozen FC PublicQuote, never an MC quote or transport estimate. No pricing is performed here. */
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
  if (!keys(v, "contract pricing_contract_version quote_id quote_version order_id order_version currency scope coverage excluded_domains plan_hash quote_snapshot_hash quoted_at published_at expires_at product_lines totals parcels completeness issues expiry_kind validity_policy") ||
    v.contract !== FULFILLMENT_QUOTE_CONTRACT || v.pricing_contract_version !== 2 || !id(v.quote_id) || !version(v.quote_version) || !version(v.order_version) ||
    !id(v.order_id) || !/^po_[A-Za-z0-9_-]+$/.test(v.order_id) || !hash(v.plan_hash) || !hash(v.quote_snapshot_hash) ||
    v.currency !== "CNY" || v.scope !== "fulfillment" || !arrayEquals(v.coverage, ["customs_duty", "customs_handling"]) || !arrayEquals(v.excluded_domains, ["vat", "ioss_filing"]) || v.expiry_kind !== "frozen") return false;
  const totals = v.totals, policy = v.validity_policy, completeness = v.completeness;
  if (!object(totals) || !keys(totals, "products_minor shipping_sell_minor duty_prepaid_minor handling_prepaid_minor payable_total_minor known_payable_subtotal_minor") || !Object.values(totals).every(minor) ||
    sum([totals.products_minor, totals.shipping_sell_minor, totals.duty_prepaid_minor, totals.handling_prepaid_minor] as number[]) !== totals.payable_total_minor || totals.known_payable_subtotal_minor !== totals.payable_total_minor) return false;
  if (!object(policy) || !keys(policy, "id version ttl_seconds preview_token_seconds known_rule_deadline") || !id(policy.id) || !version(policy.version) || !Number.isSafeInteger(policy.ttl_seconds) || Number(policy.ttl_seconds) < 60 || Number(policy.ttl_seconds) > 2592000 || policy.preview_token_seconds !== 300) return false;
  const quoted = quoteTime(v.quoted_at), published = quoteTime(v.published_at), expires = quoteTime(v.expires_at), deadline = policy.known_rule_deadline === null ? Infinity : quoteTime(policy.known_rule_deadline);
  if (![quoted, published, expires].every(Number.isFinite) || Number.isNaN(deadline) || published < quoted || expires <= published) return false;
  const ttlDeadline = published + Number(policy.ttl_seconds) * 1000;
  if (policy.id === "fulfillment-validity-fixed-48h") {
    if (policy.version !== 1 || policy.ttl_seconds !== 172800 || expires !== ttlDeadline) return false;
  } else if (!["fulfillment-validity", "fulfillment-quote-validity"].includes(policy.id) || expires !== Math.min(ttlDeadline, deadline)) return false;
  if (!object(completeness) || !keys(completeness, "parcel_plan products customs transport duty handling overall liability calculation merchant_payable compliance") ||
    Object.entries(completeness).some(([key, value]) => key === "calculation" ? !["complete", "not_calculated"].includes(String(value)) : value !== "complete")) return false;
  if (!Array.isArray(v.issues) || v.issues.some(i => !object(i) || !keys(i, "code parcel_id order_item_id fee_type blocking") || typeof i.code !== "string" ||
    !(i.parcel_id === null || typeof i.parcel_id === "string") || !(i.order_item_id === null || uuid(i.order_item_id)) || !(i.fee_type === null || ["duty", "customs_handling"].includes(String(i.fee_type))) || i.blocking !== false)) return false;
  if (!Array.isArray(v.product_lines) || !v.product_lines.length) return false;
  const items = new Set<string>(), products: number[] = [];
  for (const l of v.product_lines) {
    if (!object(l) || !keys(l, "order_item_id quantity unit_amount_minor") || !uuid(l.order_item_id) || items.has(l.order_item_id) || !version(l.quantity) || !minor(l.unit_amount_minor) || !minor(l.quantity * l.unit_amount_minor)) return false;
    items.add(l.order_item_id); products.push(l.quantity * l.unit_amount_minor);
  }
  if (sum(products) !== totals.products_minor || !Array.isArray(v.parcels) || !v.parcels.length || v.parcels.length > 100) return false;
  const parcels = new Set<string>(), shipping: number[] = [], duty: number[] = [], handling: number[] = [];
  let hasUncalculatedIncluded = false;
  for (const p of v.parcels) {
    if (!object(p) || !keys(p, "parcel_id service_id shipping_sell_minor fees") || !id(p.parcel_id) || !uuid(p.service_id) || !minor(p.shipping_sell_minor) || parcels.has(p.parcel_id) || !Array.isArray(p.fees) || p.fees.length !== 2) return false;
    shipping.push(p.shipping_sell_minor);
    parcels.add(p.parcel_id); const types = new Set();
    for (const f of p.fees) {
      if (!object(f) || !keys(f, "fee_type status responsibility estimated_cny_minor prepaid_cny_minor liability_status compliance_status calculation_status merchant_payable_status") ||
        !["duty", "customs_handling"].includes(String(f.fee_type)) || types.has(f.fee_type) || !["complete", "not_applicable"].includes(String(f.status)) ||
        f.liability_status !== "complete" || f.compliance_status !== "complete" || f.merchant_payable_status !== "complete" || !minor(f.prepaid_cny_minor)) return false;
      types.add(f.fee_type);
      const calculated = minor(f.estimated_cny_minor) && f.calculation_status === "complete";
      if (f.responsibility === "included") {
        if (f.status !== "complete" || f.prepaid_cny_minor !== 0 || !(calculated || (f.estimated_cny_minor === null && f.calculation_status === "not_calculated"))) return false;
        if (f.estimated_cny_minor === null) hasUncalculatedIncluded = true;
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
  return sum(shipping) === totals.shipping_sell_minor && sum(duty) === totals.duty_prepaid_minor && sum(handling) === totals.handling_prepaid_minor &&
    completeness.calculation === (hasUncalculatedIncluded ? "not_calculated" : "complete");
}
export function paymentBodyForQuote(quote: PaymentQuote, orderVersion: number, requestKey: string) {
  return isUnifiedPaymentQuote(quote) ? { contract: quote.contract, pricing_contract_version: 2, request_key: requestKey, quote_id: quote.quote_id,
    quote_version: quote.quote_version, order_version: orderVersion, quote_snapshot_hash: quote.quote_snapshot_hash,
    amount_minor: paymentQuoteAmount(quote), currency: quote.currency, accepted_quote: true } :
    { request_key: requestKey, quote_id: quote.quote_id, expected_version: quote.quote_version, expected_order_version: orderVersion, currency: quote.currency, amount_minor: quote.amount_minor };
}
export function frozenPaymentMatches(quote: PaymentQuote, payload: Row, orderVersion: number): boolean {
  return typeof payload.request_key === "string" && payload.request_key.length >= 8 && payload.request_key.length <= 100 &&
    (!isUnifiedPaymentQuote(quote) || quote.order_version === orderVersion) &&
    canonicalPaymentQuote(payload) === canonicalPaymentQuote(paymentBodyForQuote(quote, orderVersion, payload.request_key));
}
