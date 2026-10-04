import { createHash, randomUUID } from "node:crypto";
import { countryName } from "@/lib/countries";
import { parseAddress } from "./addresses";
import type { Address, StoreOrder } from "@/lib/types";
import { getDb } from "./db";
import { cleanEmail, cleanText } from "./http";
import { checkoutRequestFingerprint } from "./order-idempotency";
import type { CustomizationOwner } from "./customization-drafts";
import { previewBytesForDraftRevision } from "./customization-previews";
import { customerCart } from "./customer-cart";
import { parseCart, parseDestination, validateShippingQuote, type ShippingCartLine } from "./shipping";

type OrderRow = {
  id: string; order_no: string; access_token_hash: string; idempotency_key: string; request_fingerprint: string | null;
  customer_id: string | null;
  email: string; address_json: string; items_json: string; subtotal_cents: number;
  shipping_cents: number; total_cents: number; shipping_method: string; status: string; created_at: number; address_updated_at: number | null;
  fulfillment_status: "unfulfilled" | "in_progress" | "on_hold" | "fulfilled"; delivered_at: number | null;
};
export type DemoOrder = StoreOrder & { id: string; createdAt: number; customerId: string | null; addressUpdatedAt: number | null; fulfillmentStatus: OrderRow["fulfillment_status"] | "delivered" };
export type DemoOrderAdminNote = { text: string; updatedAt: number | null };
export type DemoOrderComment = { id: string; authorName: string; body: string; createdAt: number };
type Input = { cart: unknown; quoteId: unknown; email: unknown; address: unknown; idempotencyKey: unknown; accessToken: unknown };
type PrivateOrderItem = StoreOrder["items"][number] & { designSnapshot?: {
  productId: string; variantId: string; sku: string; currency: "USD"; sourceVariantId: string;
  draftId: string; revision: number; modelId: string; modelVersion: number; appId: string; environment: string;
  designReference: Record<string, unknown>;
} };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const cartSignature = (lines: ShippingCartLine[]) => JSON.stringify(lines.map((line) =>
  [line.productId, line.variantId, line.quantity, line.designSessionId ?? "", line.designReference ?? ""])
  .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));

function hydrate(row: OrderRow): DemoOrder {
  return {
    id: row.id, createdAt: row.created_at, customerId: row.customer_id, addressUpdatedAt: row.address_updated_at, fulfillmentStatus: row.delivered_at ? "delivered" : row.fulfillment_status, orderNo: row.order_no, email: row.email,
    date: new Date(row.created_at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    address: JSON.parse(row.address_json) as Address,
    items: (JSON.parse(row.items_json) as PrivateOrderItem[]).map((item, index) => {
      const { designSnapshot, ...publicItem } = item;
      return designSnapshot ? { ...publicItem, previewUrl: `/api/store/orders/${encodeURIComponent(row.order_no)}/items/${index}/preview` } : publicItem;
    }),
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

export function getDemoOrderAdminNote(id: string): DemoOrderAdminNote | null {
  const row = getDb().prepare("SELECT admin_note, admin_note_updated_at FROM demo_orders WHERE id = ?")
    .get(id) as { admin_note: string; admin_note_updated_at: number | null } | undefined;
  return row ? { text: row.admin_note, updatedAt: row.admin_note_updated_at } : null;
}

export function updateDemoOrderAdminNote(id: string, text: string): DemoOrderAdminNote | null {
  const result = getDb().prepare("UPDATE demo_orders SET admin_note = ?, admin_note_updated_at = unixepoch('now') WHERE id = ?")
    .run(text, id);
  return result.changes ? getDemoOrderAdminNote(id) : null;
}

export function listDemoOrderComments(id: string): DemoOrderComment[] {
  const rows = getDb().prepare("SELECT id, author_name, body, created_at FROM demo_order_comments WHERE order_id = ? ORDER BY created_at DESC, id DESC")
    .all(id) as { id: string; author_name: string; body: string; created_at: number }[];
  return rows.map((row) => ({ id: row.id, authorName: row.author_name, body: row.body, createdAt: row.created_at }));
}

export function createDemoOrderComment(id: string, author: { id: string; name: string }, body: string): DemoOrderComment | null {
  const commentId = `ocm_${randomUUID()}`;
  const result = getDb().prepare(`INSERT INTO demo_order_comments (id, order_id, author_id, author_name, body, created_at)
    SELECT ?, id, ?, ?, ?, unixepoch('now') FROM demo_orders WHERE id = ?`)
    .run(commentId, author.id, author.name, body, id);
  if (!result.changes) return null;
  const row = getDb().prepare("SELECT created_at FROM demo_order_comments WHERE id = ?").get(commentId) as { created_at: number };
  return { id: commentId, authorName: author.name, body, createdAt: row.created_at };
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

export function createDemoOrder(input: Input, customerId: string | null = null, draftOwners: CustomizationOwner[] = []): { order: DemoOrder; accessToken: string } {
  const db = getDb();
  if (typeof input.idempotencyKey !== "string" || !/^idem_[a-f0-9-]{36}$/.test(input.idempotencyKey) ||
      typeof input.accessToken !== "string" || !/^gst_[a-f0-9-]{36}$/.test(input.accessToken))
    throw new Error("Invalid checkout request.");
  const requestFingerprint = checkoutRequestFingerprint(input);
  const existing = db.prepare("SELECT * FROM demo_orders WHERE idempotency_key = ?").get(input.idempotencyKey) as OrderRow | undefined;
  if (existing) {
    if (existing.access_token_hash !== hash(input.accessToken)) throw new Error("This checkout request was already used.");
    if (existing.request_fingerprint !== requestFingerprint) {
      throw new Error("This checkout request was already used for different order details. Check your existing order before starting a new checkout.");
    }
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
  const variant = db.prepare(`SELECT p.title AS product_title, p.source_kind, v.title AS variant_title,
      v.sku, v.source_variant_id, v.price_cents AS price_cents
    FROM store_products p JOIN store_product_variants v ON v.product_id = p.id WHERE p.id = ? AND v.id = ?
      AND p.source_kind IN ('manual', 'model') AND p.status = 'published' AND v.status = 'active' AND v.price_cents IS NOT NULL`);
  const draft = db.prepare(`SELECT d.*, p.source_id, p.source_version, p.source_app_id, p.source_environment
    FROM customization_drafts d JOIN store_products p ON p.id = d.product_id
    WHERE d.id = ? AND d.product_id = ? AND d.variant_id = ? AND p.source_kind = 'model' AND p.customization_mode = 'full_custom'`);
  const id = `ord_${randomUUID()}`;
  const orderNo = `P${Date.now().toString(36).toUpperCase()}${randomUUID().slice(0, 4).toUpperCase()}`;
  const createdAt = Math.floor(Date.now() / 1000);
  db.exec("BEGIN IMMEDIATE");
  try {
    // Recheck at commit time so changes to shipping rules or product prices cannot be bypassed.
    if (!parseCart(input.cart, db) || !validateShippingQuote(input.quoteId, cart, destination, db)) throw new Error("Shipping or product prices changed. Review your order again.");
    if (customerId) {
      const savedCart = parseCart(customerCart(customerId, db), db);
      if (!savedCart || cartSignature(savedCart) !== cartSignature(cart)) throw new Error("Your bag changed on another device. Reload checkout and review it again.");
    }
    const orderPreviews: { index: number; mimeType: string; bytes: Uint8Array }[] = [];
    const items: PrivateOrderItem[] = cart.map((line: ShippingCartLine, index) => {
      const row = variant.get(line.productId, line.variantId) as { product_title: string; source_kind: "manual" | "model";
        variant_title: string; sku: string; source_variant_id: string | null; price_cents: number } | undefined;
      if (!row) throw new Error("A product in your bag is no longer available.");
      const base = { title: row.product_title, variant: row.variant_title, quantity: line.quantity, unitPrice: row.price_cents / 100 };
      if (row.source_kind === "manual") return { ...base, previewLabel: "Manual product" };
      const saved = draft.get(line.designSessionId!, line.productId, line.variantId) as {
        owner_kind: "customer" | "guest"; owner_id: string; revision: number;
        model_id: string; model_version: number; app_id: string; environment: string;
        source_id: string; source_version: number; source_app_id: string; source_environment: string;
        design_reference_json: string;
      } | undefined;
      const revision = Number(line.designReference);
      const preview = previewBytesForDraftRevision(line.designSessionId!, revision);
      if (!saved || !draftOwners.some((owner) => owner.kind === saved.owner_kind && owner.id === saved.owner_id) ||
          saved.revision !== revision || saved.model_id !== saved.source_id || saved.model_version !== saved.source_version ||
          saved.app_id !== saved.source_app_id || saved.environment !== saved.source_environment ||
          !preview) {
        throw new Error("Your Full Custom design changed or is unavailable. Reopen the editor and save it again.");
      }
      orderPreviews.push({ index, mimeType: preview.mimeType, bytes: preview.bytes });
      return { ...base, previewLabel: "Full Custom", personalizationMode: "full_custom",
        designSnapshot: { productId: line.productId, variantId: line.variantId, sku: row.sku, currency: "USD",
          sourceVariantId: row.source_variant_id ?? "", draftId: line.designSessionId!, revision,
          modelId: saved.model_id, modelVersion: saved.model_version,
          appId: saved.app_id, environment: saved.environment,
          designReference: JSON.parse(saved.design_reference_json) as Record<string, unknown> } };
    });
    db.prepare(`INSERT INTO demo_orders (id, order_no, access_token_hash, idempotency_key, request_fingerprint, customer_id, email, address_json, items_json,
      subtotal_cents, shipping_cents, total_cents, shipping_method, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, orderNo, hash(input.accessToken), input.idempotencyKey, requestFingerprint, customerId, email, JSON.stringify(address), JSON.stringify(items),
        quote.subtotalCents, quote.shippingCents, quote.totalCents, quote.name, createdAt);
    const savePreview = db.prepare(`INSERT INTO demo_order_item_previews (order_id, item_index, mime_type, bytes)
      VALUES (?, ?, ?, ?)`);
    for (const preview of orderPreviews) savePreview.run(id, preview.index, preview.mimeType, preview.bytes);
    if (customerId) db.prepare("DELETE FROM customer_cart_items WHERE customer_id=?").run(customerId);
    db.exec("COMMIT");
  } catch (cause) { db.exec("ROLLBACK"); throw cause; }
  return { order: getDemoOrderForAdmin(id)!, accessToken: input.accessToken };
}
