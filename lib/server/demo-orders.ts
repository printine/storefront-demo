import { printineCheckoutReference, type PreparedReadyOrderDesign } from "./designed-order-preparations";
import { safeQueueOrderNotification } from "./email-outbox";
import { databaseTransaction } from "./database-transaction";
import { getProductsByIds } from "./products";
import { storefrontProduct } from "../storefront-products";
import { createHash, randomUUID } from "node:crypto";
import { validEasyCartSnapshot, readEasyCartPreview } from "./easy-cart-snapshots";
import type { PreparedEasyOrderDesign } from "./easy-order-designs";
import { freezeCheckoutDesign, type FrozenDesignIdentity, type CheckoutDesignReference } from "./checkout-design-assets";
import { enqueueCheckoutFulfillment } from "./checkout-fulfillment-jobs";
import { frozenOrderMetadataForOrders, saveFrozenOrderItemsMetadata } from "./frozen-order-documents";
import { countryName } from "@/lib/countries";
import { parseAddress } from "./addresses";
import type { Address, OrderPaymentStatus, StoreOrder } from "@/lib/types";
import { allocateFulfillmentOrders, getDb } from "./db";
import { listFulfillmentOrders, listFulfillmentOrdersForOrders, overallFulfillmentStatus, type OrderFulfillmentStatus } from "./fulfillment-orders";
import { readPrintineShipments, readPrintineShippingSummary } from "../printine-shipments";
import { readPrintineChanges } from "../printine-changes";
import { cleanEmail, cleanText } from "./http";
import { checkoutRequestFingerprint } from "./order-idempotency";
import type { CustomizationOwner } from "./customization-drafts";
import { previewBytesForDraftRevision } from "./customization-previews";
import { customerCart } from "./customer-cart";
import { checkoutOrderPreview } from "./order-previews";
import { stageFulfillment } from "./printine-fulfillment";
import { parseCart, parseDestination, validateShippingQuote, type ShippingCartLine } from "./shipping";

type OrderRow = {
  id: string; order_no: string; access_token_hash: string; idempotency_key: string; request_fingerprint: string | null;
  customer_id: string | null;
  email: string; address_json: string; subtotal_cents: number;
  shipping_cents: number; total_cents: number; shipping_method: string; status: string; created_at: number; address_updated_at: number | null;
  fulfillment_status: "unfulfilled" | "in_progress" | "on_hold" | "fulfilled"; delivered_at: number | null;
  payment_status: OrderPaymentStatus; paid_at: number | null;
};
export type DemoOrder = StoreOrder & { id: string; createdAt: number; customerId: string | null; addressUpdatedAt: number | null; fulfillmentStatus: OrderFulfillmentStatus };
export type DemoOrderAdminNote = { text: string; updatedAt: number | null };
export type DemoOrderComment = { id: string; authorName: string; body: string; createdAt: number };
type Input = { cart: unknown; quoteId: unknown; email: unknown; address: unknown; idempotencyKey: unknown; accessToken: unknown };
type PrivateOrderItem = StoreOrder["items"][number] & { designSnapshot?: {
  productId: string; variantId: string; sku: string; currency: "USD"; sourceVariantId: string;
  draftId: string; revision: number; modelId: string; modelVersion: number; appId: string; environment: string;
  designReference?: Record<string, unknown>; preparationId?: string; designAsset?: CheckoutDesignReference; designPending?: true;
  workId?: string; workRevision?: number;
} };
type OrderItemMetadata = StoreOrder["items"][number] & { designSnapshot?: Omit<NonNullable<PrivateOrderItem["designSnapshot"]>, "designReference"> };
// Reading an order for display never hydrates the private frozen design document.
const orderSummaryColumns = `id, order_no, access_token_hash, idempotency_key, request_fingerprint,
  customer_id, email, address_json, subtotal_cents, shipping_cents, total_cents,
  shipping_method, status, created_at, address_updated_at, fulfillment_status, delivered_at, payment_status, paid_at`;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const cartSignature = (lines: ShippingCartLine[]) => JSON.stringify(lines.map((line) =>
  [line.productId, line.variantId, line.quantity, line.designSessionId ?? "", line.designReference ?? ""])
  .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));

function hydrateOrders(rows: OrderRow[]): DemoOrder[] {
  if (!rows.length) return [];
  const db = getDb();
  const ids = rows.map(row => row.id);
  const groupsByOrder = listFulfillmentOrdersForOrders(ids, db);
  const metadata = frozenOrderMetadataForOrders(ids, db);
  // Legacy custom lines retain identity in their private snapshot. Never guess
  // a product by title: old regular lines without identity get a null image.
  const productIds = [...new Set([...metadata.values()].flatMap(items =>
    (items as OrderItemMetadata[]).map(item => item.productId ?? item.designSnapshot?.productId)
      .filter((id): id is string => typeof id === "string" && id.length > 0)))];
  const productImages = new Map(getProductsByIds(productIds).map(product =>
    [product.id, storefrontProduct(product)?.imageUrl ?? null]));
  const pending = new Set<string>();
  type Receipt = { order_id: string; fulfillment_order_id: string; receipt_json: string | null };
  type Tracking = { order_id: string; fulfillment_order_id: string; carrier: string; tracking_number: string };
  const receiptsByOrder = new Map<string, Receipt[]>(), trackingByOrder = new Map<string, Tracking[]>();
  for (let offset = 0; offset < ids.length; offset += 80) {
    const batch = ids.slice(offset, offset + 80), placeholders = batch.map(() => "?").join(",");
    const jobs = db.prepare(`SELECT DISTINCT r.order_id FROM checkout_fulfillment_jobs j JOIN printine_order_requests r ON r.id=j.request_id
      WHERE r.order_id IN (${placeholders}) AND j.state IN ('pending','running')`).all(...batch) as { order_id: string }[];
    for (const job of jobs) pending.add(job.order_id);
    const receipts = db.prepare(`SELECT order_id,fulfillment_order_id,receipt_json FROM printine_order_requests
      WHERE order_id IN (${placeholders}) AND state='accepted'`).all(...batch) as Receipt[];
    for (const receipt of receipts) {
      const entries = receiptsByOrder.get(receipt.order_id) ?? [];
      entries.push(receipt); receiptsByOrder.set(receipt.order_id, entries);
    }
    const tracking = db.prepare(`SELECT order_id,fulfillment_order_id,carrier,tracking_number FROM demo_order_tracking
      WHERE order_id IN (${placeholders}) AND voided_at IS NULL`).all(...batch) as Tracking[];
    for (const entry of tracking) {
      const entries = trackingByOrder.get(entry.order_id) ?? [];
      entries.push(entry); trackingByOrder.set(entry.order_id, entries);
    }
  }
  return rows.map(row => {
  const fulfillmentPending = pending.has(row.id);
  const groups = groupsByOrder.get(row.id) ?? [];
  const overall = overallFulfillmentStatus(groups);
  const receipts = receiptsByOrder.get(row.id) ?? [];
  const storeTracking = trackingByOrder.get(row.id) ?? [];
  const snapshots = metadata.get(row.id)! as OrderItemMetadata[];
  const fulfillments = groups.map((group) => {
    const remote = receipts.find((receipt) => receipt.fulfillment_order_id === group.id);
    const receipt = remote?.receipt_json ? JSON.parse(remote.receipt_json) as {carrier?:string;tracking_number?:string} : null;
    const shipments = readPrintineShipments(receipt).filter(s => s.status !== "voided");
    return { id: group.id, provider: group.provider, status: group.status,
      shippingSummary: readPrintineShippingSummary(receipt) ?? undefined,
      changeSummary: readPrintineChanges(receipt) ?? undefined,
      shipments: shipments.length ? shipments : undefined,
      items: group.items,
      tracking: group.provider === "store" ? storeTracking.filter((entry) => entry.fulfillment_order_id === group.id).map((entry) => ({ carrier: entry.carrier, number: entry.tracking_number })) :
        shipments.length ? shipments.map(s => ({ carrier: s.carrier, number: s.tracking_number })) : receipt?.tracking_number ? [{ carrier: receipt.carrier || "Printine carrier", number: receipt.tracking_number }] : [] };
  });
  return {
    id: row.id, createdAt: row.created_at, customerId: row.customer_id, addressUpdatedAt: row.address_updated_at, fulfillmentStatus: overall, orderNo: row.order_no, email: row.email,
    ...(fulfillmentPending ? { fulfillmentPending: true } : {}),
    date: new Date(row.created_at * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    address: JSON.parse(row.address_json) as Address,
    items: snapshots.map((item, index) => {
      const { designSnapshot, ...publicItem } = item;
      const productId = item.productId ?? designSnapshot?.productId;
      const variantId = item.variantId ?? designSnapshot?.variantId;
      return { ...publicItem, ...(productId ? { productId } : {}), ...(variantId ? { variantId } : {}),
        imageUrl: item.imageUrl ?? (productId ? productImages.get(productId) : null) ?? null,
        ...(designSnapshot ? { previewUrl: `/api/store/orders/${encodeURIComponent(row.order_no)}/items/${index}/preview` } : {}) };
    }),
    subtotal: row.subtotal_cents / 100, shipping: row.shipping_cents / 100,
    total: row.total_cents / 100, shippingMethod: row.shipping_method,
    paymentStatus: row.payment_status, ...(row.paid_at ? { paidAt: row.paid_at } : {}),
    status: row.payment_status === "pending" ? "Awaiting payment" : row.payment_status === "expired" ? "Payment not completed" : overall === "cancelled" ? "Cancelled" : overall === "delivered" ? "Delivered" : overall === "fulfilled" ? "Shipped" : overall === "partially_fulfilled" ? "Partially shipped" :
      overall === "on_hold" ? "Needs attention" : overall === "in_progress" ? groups.some((group) => group.provider === "printine" && group.status === "in_progress") ? "In production" : "Preparing shipment" : "Order confirmed",
    fulfillments,
    timeline: [row.payment_status === "not_required" ? { title: "Demo order created", detail: "Order saved for this shop. No payment was taken." } :
      { title: "Order placed", detail: "Order saved for this shop. Payment is collected with Stripe in test mode." },
      ...(row.payment_status === "paid" ? [{ title: "Payment received", detail: "Paid with Stripe (test mode). No real money was charged." }] :
        row.payment_status === "expired" ? [{ title: "Payment not completed", detail: "The Stripe checkout session ended without a payment. Nothing was sent for production." }] : []),
      ...groups.filter((group) => group.status !== "unfulfilled").map((group) => ({
        title: `${group.provider === "printine" ? "Printine" : "Store"} fulfillment: ${group.status !== "on_hold" && group.shippingStatus === "partially_shipped" ? "partially shipped" : group.status.replaceAll("_", " ")}`,
        detail: `${group.items.reduce((total, item) => total + item.quantity, 0)} item(s) · ${group.provider === "printine" ? "Sandbox provider status" : "Store staff status"}`,
      }))],
  };
  });
}

export function listDemoOrders(): DemoOrder[] {
  return hydrateOrders(getDb().prepare(`SELECT ${orderSummaryColumns} FROM demo_orders ORDER BY created_at DESC, id DESC`).all() as OrderRow[]);
}

export function demoOrderClock(): number {
  return (getDb().prepare("SELECT unixepoch('now') AS now").get() as { now: number }).now;
}

export function getDemoOrderForAdmin(id: string): DemoOrder | null {
  const row = getDb().prepare(`SELECT ${orderSummaryColumns} FROM demo_orders WHERE id = ?`).get(id) as OrderRow | undefined;
  return row ? hydrateOrders([row])[0] : null;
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
  if (db.prepare("SELECT 1 FROM printine_order_requests WHERE order_id = ? LIMIT 1").get(id))
    throw new Error("This address is frozen for Printine fulfillment. Contact fulfillment support before changing the POD delivery address.");
  const address: Address = { ...JSON.parse(existing.address_json) as Address, ...parsed, country: countryName(parsed.country) };
  db.prepare("UPDATE demo_orders SET address_json = ?, address_updated_at = unixepoch('now') WHERE id = ?").run(JSON.stringify(address), id);
  return getDemoOrderForAdmin(id);
}

export function getDemoOrderForGuest(orderNo: string, token: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo) || !/^gst_[a-f0-9-]{36}$/.test(token)) return null;
  const row = getDb().prepare(`SELECT ${orderSummaryColumns} FROM demo_orders WHERE order_no = ? AND access_token_hash = ?`).get(orderNo, hash(token)) as OrderRow | undefined;
  return row ? hydrateOrders([row])[0] : null;
}

export function listDemoOrdersForCustomer(customerId: string): DemoOrder[] {
  return hydrateOrders(getDb().prepare(`SELECT ${orderSummaryColumns} FROM demo_orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC`).all(customerId) as OrderRow[]);
}

export function getDemoOrderForCustomer(orderNo: string, customerId: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo)) return null;
  const row = getDb().prepare(`SELECT ${orderSummaryColumns} FROM demo_orders WHERE order_no = ? AND customer_id = ?`).get(orderNo, customerId) as OrderRow | undefined;
  return row ? hydrateOrders([row])[0] : null;
}

export function claimDemoOrderForCustomer(orderNo: string, token: string, customerId: string, customerEmail: string): DemoOrder | null {
  if (!/^P[A-Z0-9]{8,24}$/.test(orderNo) || !/^gst_[a-f0-9-]{36}$/.test(token)) return null;
  const result = getDb().prepare(`UPDATE demo_orders SET customer_id = ?
    WHERE order_no = ? AND access_token_hash = ? AND email = ? AND (customer_id IS NULL OR customer_id = ?)`)
    .run(customerId, orderNo, hash(token), customerEmail.toLowerCase(), customerId);
  return result.changes ? getDemoOrderForCustomer(orderNo, customerId) : null;
}

/** With `awaitPayment`, Printine requests are staged but only queued (and the bag cleared) once payment is confirmed. */
export function createDemoOrder(input: Input, customerId: string | null = null, draftOwners: CustomizationOwner[] = [],
  easyDesigns: ReadonlyMap<string, PreparedEasyOrderDesign> = new Map(), options: { awaitPayment?: "stripe"; readyDesigns?: ReadonlyMap<number, PreparedReadyOrderDesign>; easyArchives?: ReadonlyMap<number, string> } = {}): { order: DemoOrder; accessToken: string } {
  const db = getDb();
  if (typeof input.idempotencyKey !== "string" || !/^idem_[a-f0-9-]{36}$/.test(input.idempotencyKey) ||
      typeof input.accessToken !== "string" || !/^gst_[a-f0-9-]{36}$/.test(input.accessToken))
    throw new Error("Invalid checkout request.");
  const { idempotencyKey, accessToken } = input;
  const requestFingerprint = checkoutRequestFingerprint(input);
  const existing = db.prepare(`SELECT ${orderSummaryColumns} FROM demo_orders WHERE idempotency_key = ?`).get(idempotencyKey) as OrderRow | undefined;
  if (existing) {
    if (existing.access_token_hash !== hash(accessToken)) throw new Error("This checkout request was already used.");
    if (existing.request_fingerprint !== requestFingerprint) {
      throw new Error("This checkout request was already used for different order details. Check your existing order before starting a new checkout.");
    }
    return { order: hydrateOrders([existing])[0], accessToken };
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
  const variant = db.prepare(`SELECT p.title AS product_title, p.source_kind, p.customization_mode, v.title AS variant_title,
      v.sku, v.source_variant_id, p.source_id, p.source_version, p.source_model_id, p.source_app_id, p.source_environment, v.price_cents AS price_cents
    FROM store_products p JOIN store_product_variants v ON v.product_id = p.id WHERE p.id = ? AND v.id = ?
      AND p.source_kind IN ('manual', 'model', 'design_product') AND p.status = 'published' AND v.status = 'active' AND v.price_cents IS NOT NULL`);
  const draft = db.prepare(`SELECT d.owner_kind,d.owner_id,d.revision,d.model_id,d.model_version,d.app_id,d.environment, p.source_id, p.source_version, p.source_app_id, p.source_environment
    FROM customization_drafts d JOIN store_products p ON p.id = d.product_id
    WHERE d.id = ? AND d.product_id = ? AND d.variant_id = ? AND p.source_kind = 'model' AND p.customization_mode = 'full_custom'`);
  const id = `ord_${randomUUID()}`;
  const orderNo = `P${Date.now().toString(36).toUpperCase()}${randomUUID().slice(0, 4).toUpperCase()}`;
  const createdAt = Math.floor(Date.now() / 1000);
  const productImages = new Map(getProductsByIds(cart.map(line => line.productId)).map(product =>
    [product.id, storefrontProduct(product)?.imageUrl ?? null]));
  const quoteId = input.quoteId;
  databaseTransaction(db, () => {
    // Recheck at commit time so changes to shipping rules or product prices cannot be bypassed.
    if (!parseCart(input.cart, db) || !validateShippingQuote(quoteId, cart, destination, db)) throw new Error("Shipping or product prices changed. Review your order again.");
    if (customerId) {
      const savedCart = parseCart(customerCart(customerId, db), db);
      if (!savedCart || cartSignature(savedCart) !== cartSignature(cart)) throw new Error("Your bag changed on another device. Reload checkout and review it again.");
    }
    const orderPreviews: { index: number; mimeType: string; bytes: Uint8Array }[] = [];
    const frozenDesigns: { index: number; identity: FrozenDesignIdentity; easy?: PreparedEasyOrderDesign }[] = [];
    const items: PrivateOrderItem[] = cart.map((line: ShippingCartLine, index) => {
      const row = variant.get(line.productId, line.variantId) as { product_title: string; source_kind: "manual" | "model" | "design_product"; customization_mode: string;
        variant_title: string; sku: string; source_variant_id: string | null; source_id: string | null; source_version: number | null; source_model_id: string | null; source_app_id: string | null; source_environment: string | null; price_cents: number } | undefined;
      if (!row) throw new Error("A product in your bag is no longer available.");
      const base = { title: row.product_title, variant: row.variant_title, quantity: line.quantity, unitPrice: row.price_cents / 100,
        productId: line.productId, variantId: line.variantId, imageUrl: productImages.get(line.productId) ?? null };
      if (row.source_kind === "manual") return { ...base, previewLabel: "Manual product" };
      if (row.source_kind === "design_product" && row.customization_mode === "ready_to_buy") {
        const prepared = options.readyDesigns?.get(index);
        if (!prepared || prepared.productId !== line.productId || prepared.variantId !== line.variantId ||
          prepared.sourceVariantId !== row.source_variant_id || prepared.workId !== row.source_id || prepared.revision !== row.source_version ||
          prepared.modelId !== row.source_model_id || prepared.appId !== row.source_app_id || prepared.environment !== row.source_environment) {
          throw new Error("The approved product or specification changed. Review your bag again.");
        }
        return { ...base, previewLabel: "Ready to buy", designSnapshot: { ...prepared, workRevision: prepared.revision,
          draftId: prepared.preparationId, sku: row.sku, currency: "USD" } };
      }
      if (row.source_kind === "design_product" && row.customization_mode === "easy_customize") {
        const saved = easyDesigns.get(line.designSessionId!);
        const current = db.prepare("SELECT design_digest,owner_kind,owner_id FROM easy_customization_snapshots WHERE id=?").get(line.designSessionId!) as {
          design_digest: string; owner_kind: string; owner_id: string;
        } | undefined;
        const preview = readEasyCartPreview(line.designSessionId!, draftOwners, db);
        if (!saved || line.personalizationMode !== "easy_customize" || line.designReference !== "1" || !current ||
          current.design_digest !== saved.digest || current.owner_kind !== saved.owner.kind || current.owner_id !== saved.owner.id ||
          !validEasyCartSnapshot(saved.id, line.productId, line.variantId, draftOwners, db) ||
          (row.source_variant_id !== null && row.source_variant_id !== saved.sourceVariantId) || !preview)
          throw new Error("Your Easy Customize design changed or is unavailable. Reopen the product and add it again.");
        orderPreviews.push({ index, ...checkoutOrderPreview("easy_customize", saved.id, 1, { mimeType: preview.mime_type, bytes: preview.bytes }) });
        const archived = options.easyArchives?.get(index);
        if (!archived && options.easyArchives) throw new Error("Your edited design was not archived. Try checkout again.");
        if (!archived) frozenDesigns.push({ index, easy: saved, identity: {
          productId: line.productId, variantId: line.variantId, draftId: saved.id, revision: 1,
          modelId: saved.modelId, modelVersion: saved.modelVersion, appId: saved.appId, environment: saved.environment,
          sourceVariantId: saved.sourceVariantId, mode: "easy_customize", owner: saved.owner,
          workId: saved.workId, workRevision: saved.workRevision, digest: saved.digest,
        } });
        return { ...base, variant: saved.specificationTitle || base.variant, previewLabel: "Easy Customize", personalizationMode: "easy_customize",
          designSnapshot: { productId: line.productId, variantId: line.variantId, sku: row.sku, currency: "USD",
            sourceVariantId: saved.sourceVariantId, draftId: saved.id, revision: archived ? saved.workRevision : 1,
            modelId: saved.modelId, modelVersion: saved.modelVersion, appId: saved.appId, environment: saved.environment,
            workId: saved.workId, workRevision: saved.workRevision, ...(archived ? { preparationId: archived } : { designPending: true }) } };
      }
      if (row.source_kind !== "model") throw new Error("A product in your bag is no longer available.");
      const saved = draft.get(line.designSessionId!, line.productId, line.variantId) as {
        owner_kind: "customer" | "guest"; owner_id: string; revision: number;
        model_id: string; model_version: number; app_id: string; environment: string;
        source_id: string; source_version: number; source_app_id: string; source_environment: string;
      } | undefined;
      const revision = Number(line.designReference);
      const preview = previewBytesForDraftRevision(line.designSessionId!, revision);
      if (!saved || !draftOwners.some((owner) => owner.kind === saved.owner_kind && owner.id === saved.owner_id) ||
          saved.revision !== revision || saved.model_id !== saved.source_id || !Number.isSafeInteger(saved.model_version) || saved.model_version < 1 || saved.model_version > saved.source_version ||
          saved.app_id !== saved.source_app_id || saved.environment !== saved.source_environment ||
          !preview) {
        throw new Error("Your Full Custom design changed or is unavailable. Reopen the editor and save it again.");
      }
      orderPreviews.push({ index, ...checkoutOrderPreview("full_custom", line.designSessionId!, revision, preview) });
      frozenDesigns.push({ index, identity: {
        productId: line.productId, variantId: line.variantId, draftId: line.designSessionId!, revision,
        modelId: saved.model_id, modelVersion: saved.model_version, appId: saved.app_id, environment: saved.environment,
        sourceVariantId: row.source_variant_id ?? "", mode: "full_custom", owner: { kind: saved.owner_kind, id: saved.owner_id },
      } });
      return { ...base, previewLabel: "Full Custom", personalizationMode: "full_custom",
        designSnapshot: { productId: line.productId, variantId: line.variantId, sku: row.sku, currency: "USD",
          sourceVariantId: row.source_variant_id ?? "", draftId: line.designSessionId!, revision,
          modelId: saved.model_id, modelVersion: saved.model_version,
          appId: saved.app_id, environment: saved.environment,
          designPending: true } };
    });
    const podApps = new Set(items.flatMap((item) => item.designSnapshot ? [`${item.designSnapshot.appId}:${item.designSnapshot.environment}`] : []));
    if (podApps.size > 1) throw new Error("This store currently connects one Printine App at a time. Check out products from different Printine Apps separately.");
    db.prepare(`INSERT INTO demo_orders (id, order_no, access_token_hash, idempotency_key, request_fingerprint, customer_id, email, address_json, items_json,
      subtotal_cents, shipping_cents, total_cents, shipping_method, created_at, payment_status, payment_provider) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, orderNo, hash(accessToken), idempotencyKey, requestFingerprint, customerId, email, JSON.stringify(address), JSON.stringify(items),
        quote.subtotalCents, quote.shippingCents, quote.totalCents, quote.name, createdAt,
        options.awaitPayment ? "pending" : "not_required", options.awaitPayment ?? null);
    for (const design of frozenDesigns) freezeCheckoutDesign(db, id, design.index, design.identity, design.easy);
    saveFrozenOrderItemsMetadata(db, id, items);
    const savePreview = db.prepare(`INSERT INTO demo_order_item_previews (order_id, item_index, mime_type, bytes)
      VALUES (?, ?, ?, ?)`);
    for (const preview of orderPreviews) savePreview.run(id, preview.index, preview.mimeType, preview.bytes);
    allocateFulfillmentOrders(db, id, false, options.readyDesigns?.size || options.easyArchives?.size ? printineCheckoutReference(idempotencyKey) : undefined);
    for (const group of listFulfillmentOrders(id, db).filter((entry) => entry.provider === "printine")) {
      const request = stageFulfillment(id, group.id);
      if (!options.awaitPayment) enqueueCheckoutFulfillment(request.id, db);
    }
    if (customerId && !options.awaitPayment) db.prepare("DELETE FROM customer_cart_items WHERE customer_id=?").run(customerId);
  });
  safeQueueOrderNotification("order_created", id, id);
  return { order: getDemoOrderForAdmin(id)!, accessToken };
}
