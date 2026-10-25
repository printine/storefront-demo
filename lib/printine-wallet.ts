export const WALLET_TRANSACTION_TYPES = {
  top_up: { label: "Top-up", description: "Account credit" },
  fulfillment_charge: { label: "Fulfillment charge", description: "Order fulfillment charge" },
  product_cost: { label: "Product cost", description: "Product cost charge" },
  domestic_shipping_cost: { label: "Domestic shipping", description: "Domestic shipping charge" },
  international_shipping_cost: { label: "International shipping", description: "International shipping charge" },
  adjustment: { label: "Adjustment", description: "Account balance adjustment" },
  reversal: { label: "Reversal", description: "Transaction reversal" },
  refund: { label: "Refund", description: "Order refund" },
  other: { label: "Other", description: "Account transaction" },
} as const;

export type WalletTransactionType = keyof typeof WALLET_TRANSACTION_TYPES;
export type WalletTransaction = {
  id: string;
  created_at: string;
  type: WalletTransactionType;
  description: string;
  amount_minor: number;
  balance_after_minor: number | null;
  currency: string;
};
export type WalletTransactionPage = {
  items: WalletTransaction[];
  page: number;
  size: number;
  hasMore: boolean;
  limitReached: boolean;
};
export type WalletFilters = { from: string; to: string; type: string };

export function walletEnvironmentLabel(environment?: string) {
  if (environment === "development") return "Sandbox";
  if (environment === "production" || environment === "live") return "Production";
  return "Not connected";
}

export function walletTimestamp(value: string) {
  const utc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  return Date.parse(utc);
}

export function formatWalletTimestamp(value: string) {
  const timestamp = walletTimestamp(value);
  return Number.isFinite(timestamp) ? `${new Date(timestamp).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC` : "Unavailable";
}

export function formatWalletMinor(amount: number | null, currency: string) {
  if (amount === null) return "Unavailable";
  const formatter = new Intl.NumberFormat("en-US", { style: "currency", currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(amount / 10 ** digits);
}

// Presentation projection only. Financial records and their original descriptions stay in Printine.
export function walletTransactionPage(value: unknown, expectedPage: number): WalletTransactionPage {
  const data = value as { items?: unknown[]; page?: unknown; size?: unknown } | null;
  if (!data || !Array.isArray(data.items) || data.page !== expectedPage || data.size !== 30 || data.items.length > 30) throw new Error("Printine returned an invalid transaction page.");
  const items = data.items.map((entry): WalletTransaction => {
    if (!entry || typeof entry !== "object") throw new Error("Printine returned an invalid transaction.");
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id || typeof row.created_at !== "string" || !Number.isFinite(walletTimestamp(row.created_at)) ||
      !Number.isSafeInteger(row.amount_minor) || typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency) ||
      (row.balance_after_minor != null && !Number.isSafeInteger(row.balance_after_minor))) throw new Error("Printine returned an invalid transaction.");
    const type: WalletTransactionType = typeof row.type === "string" && Object.hasOwn(WALLET_TRANSACTION_TYPES, row.type) ? row.type as WalletTransactionType : "other";
    const order = typeof row.external_order_id === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._/#:-]{0,99}$/.test(row.external_order_id) ? row.external_order_id : null;
    return {
      id: row.id,
      created_at: row.created_at,
      type,
      description: `${WALLET_TRANSACTION_TYPES[type].description}${order ? ` · Order ${order}` : ""}`,
      amount_minor: row.amount_minor as number,
      balance_after_minor: row.balance_after_minor == null ? null : row.balance_after_minor as number,
      currency: row.currency,
    };
  });
  return { items, page: expectedPage, size: 30, hasMore: items.length === 30 && expectedPage < 10000, limitReached: items.length === 30 && expectedPage === 10000 };
}

export function mergeWalletTransactions(existing: WalletTransaction[], incoming: WalletTransaction[]) {
  const ids = new Set(existing.map(item => item.id));
  return [...existing, ...incoming.filter(item => { if (ids.has(item.id)) return false; ids.add(item.id); return true; })];
}

export function filterWalletTransactions(items: WalletTransaction[], filters: WalletFilters) {
  const start = filters.from ? Date.parse(`${filters.from}T00:00:00Z`) : -Infinity;
  const end = filters.to ? Date.parse(`${filters.to}T23:59:59.999Z`) : Infinity;
  return items.filter(item => {
    const at = walletTimestamp(item.created_at);
    return at >= start && at <= end && (!filters.type || item.type === filters.type);
  });
}

export function paginateWalletTransactions(items: WalletTransaction[], page: number, size = 15) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.max(1, Math.min(page, pages));
  return { items: items.slice((current - 1) * size, current * size), page: current, pages, total: items.length };
}
