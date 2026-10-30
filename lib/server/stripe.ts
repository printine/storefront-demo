import { recordCustomerPayment, queueFinancialSync } from "./financials";
import { appCheckoutUrls, parseAppCheckoutReturn, type AppCheckoutReturn } from "./app-checkout-return";
import { safeQueueOrderNotification } from "./email-outbox";
import { databaseTransaction } from "./database-transaction";
import { enqueueCheckoutFulfillment } from "./checkout-fulfillment-jobs";
import { getDb } from "./db";
import { frozenOrderItemsMetadata } from "./frozen-order-documents";
import { publicOrigin, readIntegration, saveIntegration, secretHint } from "./integrations";

type StripeConfig = Record<string, never>;
type StripeSecrets = { secretKey: string; webhookSecret: string };
type FormValue = string | number | boolean | null | undefined | FormValue[] | { [key: string]: FormValue };
export type StripeCheckoutSession = {
  id: string; object: "checkout.session"; url: string | null; status: "open" | "complete" | "expired" | null;
  payment_status: "paid" | "unpaid" | "no_payment_required"; amount_total: number | null; currency: string | null;
  client_reference_id: string | null; metadata: Record<string, string> | null; payment_intent: string | { id: string } | null; livemode: boolean;
};
type OrderPaymentRow = { id: string; order_no: string; email: string; customer_id: string | null; total_cents: number; subtotal_cents: number; shipping_cents: number;
  shipping_method: string; payment_status: string; stripe_session_id: string | null };

export const STRIPE_WEBHOOK_PATH = "/api/stripe/webhook";
const SESSION_TTL = 60 * 60;
const SIGNATURE_TOLERANCE = 5 * 60;

export class StripeError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

export function stripeWebhookUrl(requestOrigin: string) {
  return `${publicOrigin(requestOrigin)}${STRIPE_WEBHOOK_PATH}`;
}

function settings() {
  const saved = readIntegration<StripeConfig, StripeSecrets>("stripe");
  if (saved.secrets.secretKey && /^(sk|rk)_live_/.test(saved.secrets.secretKey)) throw new StripeError('Only Stripe test credentials are supported.',503);
  const ready = Boolean(saved.secrets.secretKey && saved.secrets.webhookSecret);
  return { ...saved, ready, active: saved.enabled && ready };
}

export function stripeCheckoutEnabled() {
  try { return settings().active; } catch { return false; }
}

export function stripeSettingsStatus(requestOrigin: string) {
  const saved = settings();
  return { enabled: saved.enabled, ready: saved.ready, secretKeyHint: saved.sources.secretKey === "worker" ? null : secretHint(saved.secrets.secretKey), webhookSecretHint: saved.sources.webhookSecret === "worker" ? null : secretHint(saved.secrets.webhookSecret), credentialSources: saved.sources, configured: { secretKey: Boolean(saved.secrets.secretKey), webhookSecret: Boolean(saved.secrets.webhookSecret) },
    webhookUrl: stripeWebhookUrl(requestOrigin), updatedAt: saved.updatedAt };
}

/** Only Stripe sandbox (test mode) keys are accepted; live keys would charge real cards. */
export async function saveStripeSettings(input: { enabled: boolean; secretKey?: string; webhookSecret?: string; removeSecrets?: string[] }, actorId: string, requestOrigin: string) {
  const secretKey = input.secretKey?.trim();
  const webhookSecret = input.webhookSecret?.trim();
  if (secretKey && /^(sk|rk)_live_/.test(secretKey)) throw new StripeError("Live keys are not allowed. Use a test mode secret key from your Stripe sandbox.");
  if (secretKey && !/^(sk|rk)_test_[A-Za-z0-9]{10,240}$/.test(secretKey)) throw new StripeError("Enter a Stripe test secret key starting with sk_test_ or rk_test_.");
  if (webhookSecret && !/^whsec_[A-Za-z0-9+/=]{10,200}$/.test(webhookSecret)) throw new StripeError("Enter the webhook signing secret starting with whsec_.");
  const current = settings();
  if (input.enabled && !((secretKey || (!input.removeSecrets?.includes("secretKey") && current.secrets.secretKey)) && (webhookSecret || (!input.removeSecrets?.includes("webhookSecret") && current.secrets.webhookSecret))))
    throw new StripeError("Add a test secret key and a webhook signing secret before enabling Stripe payments.");
  if (secretKey) await stripeRequest(secretKey, "GET", "/v1/checkout/sessions?limit=1").catch((cause) => {
    throw new StripeError(cause instanceof StripeError && cause.status === 401 ? "Stripe rejected this secret key." : "Stripe could not verify this key. Check its permissions and try again.");
  });
  const secrets: Partial<StripeSecrets> = {};
  if (secretKey) secrets.secretKey = secretKey;
  if (webhookSecret) secrets.webhookSecret = webhookSecret;
  await saveIntegration<StripeConfig, StripeSecrets>("stripe", { enabled: input.enabled, config: {}, secrets, removeSecrets: input.removeSecrets }, actorId);
  return stripeSettingsStatus(requestOrigin);
}

export function encodeStripeForm(values: Record<string, FormValue>) {
  const form = new URLSearchParams();
  const add = (key: string, value: FormValue) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((entry, index) => add(`${key}[${index}]`, entry));
    else if (typeof value === "object") for (const [child, entry] of Object.entries(value)) add(`${key}[${child}]`, entry);
    else form.append(key, String(value));
  };
  for (const [key, value] of Object.entries(values)) add(key, value);
  return form;
}

async function stripeRequest<T>(secretKey: string, method: "GET" | "POST", path: string, body?: Record<string, FormValue>, idempotencyKey?: string): Promise<T> {
  let response: Response;
  try { response = await fetch(`https://api.stripe.com${path}`, {
    method, cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${secretKey}`, "Stripe-Version": "2024-06-20",
      ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: body ? encodeStripeForm(body).toString() : undefined,
  }); } catch { throw new StripeError("Stripe could not be reached. Try again later.", 502); }
  const result = await response.json().catch(() => null) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !result) throw new StripeError(`Stripe request failed (${response.status}).`, response.status);
  return result;
}

function activeKey() {
  const saved = settings();
  if (!saved.active) throw new StripeError("Stripe payments are not available.", 503);
  return saved.secrets.secretKey!;
}

function orderForPayment(orderId: string) {
  return getDb().prepare(`SELECT id, order_no, email, customer_id, total_cents, subtotal_cents, shipping_cents, shipping_method, payment_status, stripe_session_id
    FROM demo_orders WHERE id = ?`).get(orderId) as OrderPaymentRow | undefined;
}

export function retrieveCheckoutSession(sessionId: string) {
  if (!/^cs_test_[A-Za-z0-9]{10,200}$/.test(sessionId)) throw new StripeError("Invalid checkout session.", 400);
  return stripeRequest<StripeCheckoutSession>(activeKey(), "GET", `/v1/checkout/sessions/${sessionId}`);
}

/** Reuses the order's open session so a retried checkout cannot create a second payment for the same order. */
export async function createCheckoutSession(orderId: string, requestOrigin: string, appReturn?: AppCheckoutReturn) {
  if (appReturn && !parseAppCheckoutReturn(appReturn)) throw new StripeError("Invalid app payment return.", 400);
  const secretKey = activeKey();
  const order = orderForPayment(orderId);
  if (!order) throw new StripeError("Order not found.", 404);
  if (order.payment_status !== "pending") throw new StripeError("This order is not awaiting payment.", 409);
  if (order.stripe_session_id) {
    const existing = await stripeRequest<StripeCheckoutSession>(secretKey, "GET", `/v1/checkout/sessions/${order.stripe_session_id}`);
    if (existing.status === "open" && existing.url) return existing;
    if (existing.status === "complete") { await settleCheckoutSession(existing); throw new StripeError("This order has already been paid.", 409); }
  }
  const items = frozenOrderItemsMetadata(orderId, getDb()) as { title: string; variant: string; quantity: number; unitPrice: number }[];
  const lineItems = items.map((item) => ({ quantity: item.quantity,
    price_data: { currency: "usd", unit_amount: Math.round(item.unitPrice * 100), product_data: { name: item.variant ? `${item.title} · ${item.variant}`.slice(0, 250) : item.title.slice(0, 250) } } }));
  const itemsTotal = lineItems.reduce((total, line) => total + line.quantity * line.price_data.unit_amount, 0);
  const origin = publicOrigin(requestOrigin);
  const nativeUrls = appReturn ? appCheckoutUrls(origin, order.order_no, appReturn) : null;
  const session = await stripeRequest<StripeCheckoutSession>(secretKey, "POST", "/v1/checkout/sessions", {
    mode: "payment",
    line_items: itemsTotal === order.subtotal_cents ? lineItems : [{ quantity: 1, price_data: { currency: "usd", unit_amount: order.subtotal_cents, product_data: { name: `Order ${order.order_no}` } } }],
    shipping_options: [{ shipping_rate_data: { type: "fixed_amount", display_name: order.shipping_method.slice(0, 100) || "Shipping", fixed_amount: { amount: order.shipping_cents, currency: "usd" } } }],
    customer_email: order.email, client_reference_id: order.id,
    metadata: { order_id: order.id, order_no: order.order_no,
      ...(appReturn ? { app_return_version: "1", app_return_state: appReturn.state } : {}) },
    payment_intent_data: { metadata: { order_id: order.id, order_no: order.order_no } },
    success_url: nativeUrls?.success ?? `${origin}/checkout/complete?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: nativeUrls?.cancel ?? `${origin}/checkout?payment=cancelled&order=${encodeURIComponent(order.order_no)}`,
    expires_at: Math.floor(Date.now() / 1000) + SESSION_TTL,
  }, `checkout_${order.id}_${order.stripe_session_id ?? "first"}`);
  if (session.livemode) throw new StripeError("Stripe returned a live mode session. Only test mode is supported.", 502);
  getDb().prepare("UPDATE demo_orders SET stripe_session_id = ? WHERE id = ? AND payment_status = 'pending'").run(session.id, order.id);
  return session;
}

/** Applies the session's outcome to its order. Safe to call repeatedly from the webhook and the return page. */
export async function settleCheckoutSession(session: StripeCheckoutSession, asyncPaymentFailed = false): Promise<{ orderId: string; orderNo: string; paymentStatus: string; newlyPaid: boolean } | null> {
  const orderId = session.metadata?.order_id ?? session.client_reference_id;
  if (!orderId || session.livemode) return null;
  const db = getDb();
  const order = orderForPayment(orderId);
  if (!order) return null;
  let newlyPaid = false;
  if (session.status === "complete" && session.payment_status === "paid") {
    if (session.amount_total !== order.total_cents || session.currency !== "usd") throw new StripeError(`Paid amount does not match order ${order.order_no}.`, 409);
    const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
    databaseTransaction(db, () => {
      const updated = db.prepare(`UPDATE demo_orders SET payment_status = 'paid', paid_at = unixepoch('now'), stripe_session_id = ?, stripe_payment_intent_id = ?
        WHERE id = ? AND payment_status IN ('pending', 'expired')`).run(session.id, intent, order.id);
      if (!updated.changes) return;
      newlyPaid = true;
      const requests = db.prepare("SELECT id FROM printine_order_requests WHERE order_id = ?").all(order.id) as { id: string }[];
      for (const request of requests) enqueueCheckoutFulfillment(request.id, db);
      if (order.customer_id) db.prepare("DELETE FROM customer_cart_items WHERE customer_id = ?").run(order.customer_id);
    });
  } else if (session.status === "expired" || asyncPaymentFailed) {
    db.prepare("UPDATE demo_orders SET payment_status = 'expired' WHERE id = ? AND payment_status = 'pending' AND stripe_session_id = ?").run(order.id, session.id);
  }
  if (newlyPaid) {
    try { const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
      if (intent) recordCustomerPayment(order.id, intent, "USD", order.total_cents, session.id);
    } catch { /* The confirmed customer payment remains successful; reconciliation stays pending. */ }
    safeQueueOrderNotification("payment_confirmed", session.id, order.id);
  }
  const current = orderForPayment(order.id)!;
  return { orderId: order.id, orderNo: order.order_no, paymentStatus: current.payment_status, newlyPaid };
}

/** Expires the open session after the shopper cancels, unless Stripe already completed it. */
export async function cancelCheckoutSession(orderId: string) {
  const order = orderForPayment(orderId);
  if (!order || order.payment_status !== "pending" || !order.stripe_session_id) return order?.payment_status ?? null;
  const secretKey = activeKey();
  let session = await stripeRequest<StripeCheckoutSession>(secretKey, "GET", `/v1/checkout/sessions/${order.stripe_session_id}`);
  if (session.status === "open") session = await stripeRequest<StripeCheckoutSession>(secretKey, "POST", `/v1/checkout/sessions/${session.id}/expire`, {});
  return (await settleCheckoutSession(session))?.paymentStatus ?? order.payment_status;
}

const encoder = new TextEncoder();

function timingSafeEqualHex(left: string, right: string) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index++) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

export async function stripeSignature(secret: string, timestamp: number, payload: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${payload}`));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyStripeWebhook(payload: string, header: string | null, now = Math.floor(Date.now() / 1000)) {
  const secret = settings().secrets.webhookSecret;
  if (!secret) throw new StripeError("Stripe webhooks are not configured.", 503);
  const parts = (header ?? "").split(",").map((part) => part.split("=", 2) as [string, string]);
  const timestamp = Number(parts.find(([key]) => key === "t")?.[1]);
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!Number.isSafeInteger(timestamp) || !signatures.length) throw new StripeError("Missing Stripe signature.", 400);
  if (Math.abs(now - timestamp) > SIGNATURE_TOLERANCE) throw new StripeError("Stripe signature timestamp is outside the tolerance.", 400);
  const expected = await stripeSignature(secret, timestamp, payload);
  if (!signatures.some((signature) => timingSafeEqualHex(signature, expected))) throw new StripeError("Invalid Stripe signature.", 400);
  const event = JSON.parse(payload) as { id: string; type: string; livemode: boolean; data: { object: StripeCheckoutSession } };
  if (event.livemode) throw new StripeError("Live mode events are not accepted.", 400);
  return event;
}

/** A verified event only schedules reconciliation; current Stripe records are read server-side. */
export function queueStripeFinancialEvent(event: { type: string; data: { object: unknown } }) {
  if (!['charge.succeeded','charge.updated','charge.refunded','refund.created','charge.refund.updated','refund.updated','refund.failed','charge.dispute.created','charge.dispute.closed'].includes(event.type)) return;
  const item = event.data.object as { payment_intent?: unknown };
  if (!item || typeof item.payment_intent !== 'string') return;
  const row = getDb().prepare('SELECT id FROM demo_orders WHERE stripe_payment_intent_id=?').get(item.payment_intent) as {id:string}|undefined;
  if (row) queueFinancialSync(row.id);
}
