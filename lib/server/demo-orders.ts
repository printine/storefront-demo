import { createHash, randomUUID } from "node:crypto";
import { countryName } from "@/lib/countries";
import { parseAddress } from "./addresses";
import type { Address, StoreOrder } from "@/lib/types";
import { getDb } from "./db";
import { cleanEmail, cleanText } from "./http";
import { parseCart, parseDestination, validateShippingQuote, type ShippingCartLine } from "./shipping";

type OrderRow = {
  id: string; order_no: string; access_token_hash: string; idempotency_key: string;
  customer_id: string | null;
  email: string; address_json: string; items_json: string; subtotal_cents: number;
  shipping_cents: number; total_cents: number; shipping_method: string; status: string; created_at: number; address_updated_at: number | null;
};
export type DemoOrder = StoreOrder & { id: string; createdAt: number; customerId: string | null; addressUpdatedAt: number | null };
type Input = { cart: unknown; quoteId: unknown; email: unknown; address: unknown; idempotencyKey: unknown; accessToken: unknown };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function hydrate(row: OrderRow): DemoOrder {
  return {
    id: row.id, createdAt: row.created_at, customerId: row.customer_id, addressUpdatedAt: row.address_updated_at, orderNo: row.order_no, email: row.email,
    date: new Date(row.created_at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    address: JSON.parse(row.address_json) as Address,
    items: JSON.parse(row.items_json) as StoreOrder["items"],
    subtotal: row.subtotal_cents / 100, shipping: row.shipping_cents / 100,
    total: row.total_cents / 100, shippingMethod: row.shipping_method,
    status: "Order confirmed",
    timeline: [{ title: "Demo order created", detail: "Order saved for this shop. No payment was taken or fulfillment submitted." }],
  };
}

export function listDemoOrders(): DemoOrder[] {
  return (getDb().prepare("SELECT * FROM demo_orders ORDER BY created_at DESC, id DESC").all() as OrderRow[]).map(hydrate);
}

export function demoOrderClock(): number {
  return (getDb().prepare("SELECT unixepoch('now') AS now").get() as { now: number }).now;
}

export function getDemoOrderForAdmin(id: string): DemoOrder | null {
  const row = getDb().prepare("SELECT * FROM demo_orders WHERE id = ?").get(id) as OrderRow | undefined;
  return row ? hydrate(row) : null;
}

export function updateDemoOrderAddress(id: string, value: Record<string, unknown> | null): DemoOrder | null {
  const parsed = parseAddress(value);
  if (!parsed) throw new Error("Complete the name, street, city, postal code, and country. Check field lengths.");
  const db = getDb();
  const existing = db.prepare("SELECT address_json FROM demo_orders WHERE id = ?").get(id) as { address_json: string } | undefined;
  if (!existing) return null;
  const address: Address = { ...JSON.parse(existing.address_json) as Address, ...parsed, country: countryName(parsed.country) };
  db.prepare("UPDATE demo_orders SET address_json = ?, address_updated_at = unixepoch('now') WHERE id = ?").run(JSON.stringify(address), id);
  return getDemoOrderForAdmin(id);
}

export function getDemoOrderForGuest(orderNo: string, token: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo) || !/^gst_[a-f0-9-]{36}$/.test(token)) return null;
  const row = getDb().prepare("SELECT * FROM demo_orders WHERE order_no = ? AND access_token_hash = ?").get(orderNo, hash(token)) as OrderRow | undefined;
  return row ? hydrate(row) : null;
}

export function listDemoOrdersForCustomer(customerId: string): DemoOrder[] {
  return (getDb().prepare("SELECT * FROM demo_orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC").all(customerId) as OrderRow[]).map(hydrate);
}

export function getDemoOrderForCustomer(orderNo: string, customerId: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo)) return null;
  const row = getDb().prepare("SELECT * FROM demo_orders WHERE order_no = ? AND customer_id = ?").get(orderNo, customerId) as OrderRow | undefined;
  return row ? hydrate(row) : null;
}

export function claimDemoOrderForCustomer(orderNo: string, token: string, customerId: string, customerEmail: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo) || !/^gst_[a-f0-9-]{36}$/.test(token)) return null;
  const result = getDb().prepare(`UPDATE demo_orders SET customer_id = ?
    WHERE order_no = ? AND access_token_hash = ? AND email = ? AND (customer_id IS NULL OR customer_id = ?)`)
    .run(customerId, orderNo, hash(token), customerEmail.toLowerCase(), customerId);
  return result.changes ? getDemoOrderForCustomer(orderNo, customerId) : null;
}

export function createDemoOrder(input: Input, customerId: string | null = null): { order: DemoOrder; accessToken: string } {
  const db = getDb();
  if (typeof input.idempotencyKey !== "string" || !/^idem_[a-f0-9-]{36}$/.test(input.idempotencyKey) ||
      typeof input.accessToken !== "string" || !/^gst_[a-f0-9-]{36}$/.test(input.accessToken))
    throw new Error("Invalid checkout request.");
  const existing = db.prepare("SELECT * FROM demo_orders WHERE idempotency_key = ?").get(input.idempotencyKey) as OrderRow | undefined;
  if (existing) {
    if (existing.access_token_hash !== hash(input.accessToken)) throw new Error("This checkout request was already used.");
    return { order: hydrate(existing), accessToken: input.accessToken };
  }
  const email = cleanEmail(input.email);
  const raw = input.address && typeof input.address === "object" && !Array.isArray(input.address) ? input.address as Record<string, unknown> : null;
  const firstName = cleanText(raw?.firstName, 100);
  const lastName = cleanText(raw?.lastName, 100);
  const address1 = cleanText(raw?.address1, 200);
  const address2 = typeof raw?.address2 === "string" && raw.address2.length <= 200 ? raw.address2.trim() : "";
  const city = cleanText(raw?.city, 100);
  const phone = typeof raw?.phone === "string" && raw.phone.length <= 50 ? raw.phone.trim() : "";
  const destination = parseDestination({ countryCode: raw?.country, state: raw?.state, postal: raw?.postal });
  const postal = cleanText(destination?.postal, 30);
  const cart = parseCart(input.cart, db);
  if (!email || !firstName || !lastName || !address1 || !city || !destination || !postal || !cart ||
      typeof input.quoteId !== "string" || !/^shipq_[a-f0-9-]{36}$/.test(input.quoteId)) {
    throw new Error("Check the cart, contact details, shipping address, and delivery method.");
  }
  const quote = validateShippingQuote(input.quoteId, cart, destination, db);
  if (!quote) throw new Error("Shipping or product prices changed. Review your order again.");
  const address: Address = { id: "checkout", firstName, lastName, phone, country: countryName(destination.countryCode), address1, address2, city, state: destination.state, postal };
  const variant = db.prepare(`SELECT p.title AS product_title, v.title AS variant_title, v.price_cents AS price_cents
    FROM store_products p JOIN store_product_variants v ON v.product_id = p.id WHERE p.id = ? AND v.id = ?
      AND p.source_kind = 'manual' AND p.status = 'published' AND v.status = 'active'`);
  const items = cart.map((line: ShippingCartLine) => {
    const row = variant.get(line.productId, line.variantId) as { product_title: string; variant_title: string; price_cents: number };
    return { title: row.product_title, variant: row.variant_title, quantity: line.quantity, unitPrice: row.price_cents / 100, previewLabel: "Manual product" };
  });
  const id = `ord_${randomUUID()}`;
  const orderNo = `P${Date.now().toString(36).toUpperCase()}${randomUUID().slice(0, 4).toUpperCase()}`;
  const createdAt = Math.floor(Date.now() / 1000);
  db.exec("BEGIN IMMEDIATE");
  try {
    // Recheck at commit time so changes to shipping rules or product prices cannot be bypassed.
    if (!parseCart(input.cart, db) || !validateShippingQuote(input.quoteId, cart, destination, db)) throw new Error("Shipping or product prices changed. Review your order again.");
    db.prepare(`INSERT INTO demo_orders (id, order_no, access_token_hash, idempotency_key, customer_id, email, address_json, items_json,
      subtotal_cents, shipping_cents, total_cents, shipping_method, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, orderNo, hash(input.accessToken), input.idempotencyKey, customerId, email, JSON.stringify(address), JSON.stringify(items),
        quote.subtotalCents, quote.shippingCents, quote.totalCents, quote.name, createdAt);
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
  return { order: getDemoOrderForAdmin(id)!, accessToken: input.accessToken };
}
