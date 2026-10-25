/** Retail estimates only. Fulfillment quotations and customer checkout use their existing prices. */
export const PRICING_ROUNDING = ["up_cent", "up_0_50", "up_dollar", "up_99"] as const;
export type PricingRounding = typeof PRICING_ROUNDING[number];
export type PricingRules = {
  markupPercent: number;
  minimumProfitCny: number;
  exchangeRateCnyPerUsd: number;
  domesticShippingReserveCny: number;
  warehouseHandlingReserveCny: number;
  afterSalesReserveCny: number;
  rounding: PricingRounding;
};
export type PricingSettings = { rules: PricingRules | null; version: number; updatedAt: number | null };
export type PriceCalculation = { ok: true; priceCents: number; skuCostCny: number; reservesCny: number; estimatedCostCny: number; profitCny: number; sellingPriceCny: number; unroundedUsd: number } | { ok: false; reason: string };
const MONEY_FIELDS = ["minimumProfitCny", "domesticShippingReserveCny", "warehouseHandlingReserveCny", "afterSalesReserveCny"] as const;

/** Parse decimal notation exactly, without binary floating point multiplication. */
function scaled(value: unknown, digits: number, maximum: number): bigint | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value));
  if (!match || (match[2]?.length ?? 0) > digits) return null;
  return BigInt(match[1]) * BigInt(10) ** BigInt(digits) + BigInt((match[2] ?? "").padEnd(digits, "0") || "0");
}

export function parsePricingRules(value: unknown): PricingRules | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (scaled(row.markupPercent, 2, 10_000) === null || scaled(row.exchangeRateCnyPerUsd, 6, 1_000_000) === null || row.exchangeRateCnyPerUsd === 0 ||
      MONEY_FIELDS.some(key => scaled(row[key], 2, 1_000_000) === null) || !PRICING_ROUNDING.includes(row.rounding as PricingRounding)) return null;
  return { markupPercent: row.markupPercent as number, minimumProfitCny: row.minimumProfitCny as number,
    exchangeRateCnyPerUsd: row.exchangeRateCnyPerUsd as number, domesticShippingReserveCny: row.domesticShippingReserveCny as number,
    warehouseHandlingReserveCny: row.warehouseHandlingReserveCny as number, afterSalesReserveCny: row.afterSalesReserveCny as number,
    rounding: row.rounding as PricingRounding };
}

export function parsePricingUpdate(value: unknown): { rules: PricingRules; version: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>, rules = parsePricingRules(row.rules);
  return rules && Number.isSafeInteger(row.version) && (row.version as number) >= 0 && (row.version as number) < Number.MAX_SAFE_INTEGER
    ? { rules, version: row.version as number } : null;
}
const ceilDivide = (numerator: bigint, denominator: bigint) => (numerator + denominator - BigInt(1)) / denominator;

/** Round upward so rounding cannot reduce the configured minimum profit or markup. */
export function calculateDefaultPrice(skuCostCny: unknown, input: PricingRules): PriceCalculation {
  const rules = parsePricingRules(input);
  if (!rules) return { ok: false, reason: "Complete valid pricing rules, including a positive CNY per USD exchange rate." };
  const cost = scaled(skuCostCny, 2, 1_000_000);
  if (cost === null) return { ok: false, reason: "A complete, non-negative Printine SKU cost in CNY with at most two decimal places is required." };
  const reserves = MONEY_FIELDS.filter(key => key !== "minimumProfitCny").reduce((total, key) => total + scaled(rules[key], 2, 1_000_000)!, BigInt(0));
  const estimated = cost + reserves;
  // CNY cents * 10,000 retains fractional cents from a percentage with two decimal places.
  const markupProfit = estimated * scaled(rules.markupPercent, 2, 10_000)!;
  const minimumProfit = scaled(rules.minimumProfitCny, 2, 1_000_000)! * BigInt(10_000);
  const profit = markupProfit > minimumProfit ? markupProfit : minimumProfit;
  const selling = estimated * BigInt(10_000) + profit;
  const rate = scaled(rules.exchangeRateCnyPerUsd, 6, 1_000_000)!;
  const numerator = selling * BigInt(1_000_000), denominator = BigInt(10_000) * rate;
  let cents = ceilDivide(numerator, denominator);
  if (rules.rounding === "up_0_50") cents = ceilDivide(cents, BigInt(50)) * BigInt(50);
  if (rules.rounding === "up_dollar") cents = ceilDivide(cents, BigInt(100)) * BigInt(100);
  if (rules.rounding === "up_99") cents = (cents / BigInt(100)) * BigInt(100) + BigInt(99);
  // Match the existing merchant editor's maximum, and never generate a zero selling price.
  if (cents <= BigInt(0) || cents > BigInt(100_000_000)) return { ok: false, reason: "The calculated selling price must be greater than zero and at most USD 1,000,000. Review costs, profit and exchange rate." };
  return { ok: true, priceCents: Number(cents), skuCostCny: Number(cost) / 100, reservesCny: Number(reserves) / 100,
    estimatedCostCny: Number(estimated) / 100, profitCny: Number(profit) / 1_000_000,
    sellingPriceCny: Number(selling) / 1_000_000, unroundedUsd: Number(numerator) / Number(denominator) / 100 };
}

export type ImportPricing = { status: "priced"; priceCents: number } | { status: "unconfigured" | "unavailable"; priceCents: null; reason: string };
/** Public Model salePrice is the merchant's catalog cost, never Mockup's private costPrice.
 * The current public Design Work contract supplies no designer-inclusive SKU costs or bindings.
 * Never substitute an associated Model's price: that would silently omit designer fees.
 */
export function defaultImportPrice(sourceKind: "model" | "design_product", variant: { salePrice?: unknown; saleCurrency?: unknown } | null, rules: PricingRules | null): ImportPricing {
  if (!rules) return { status: "unconfigured", priceCents: null, reason: "Save default pricing rules or enter a selling price manually." };
  if (sourceKind === "design_product") return { status: "unavailable", priceCents: null, reason: "Default pricing is unavailable: Printine has not supplied a complete designer-inclusive SKU cost for this Design Work. Enter a confirmed selling price manually." };
  if (variant?.saleCurrency !== "CNY") return { status: "unavailable", priceCents: null, reason: "Printine has not supplied a confirmed SKU cost in CNY. Enter a selling price manually." };
  const result = calculateDefaultPrice(variant.salePrice, rules);
  return result.ok ? { status: "priced", priceCents: result.priceCents } : { status: "unavailable", priceCents: null, reason: result.reason };
}
