import { safeQueueOrderNotification } from "./email-outbox";
import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { connectionStatus, printineRequest, verifySavedConnection, PrintineApiError } from "./printine";
import { beginAuthorizedPayment, type PaymentAuthorizationContext } from "./payment-security";
import { reconcileFulfillmentPayment } from "./printine-fulfillment";
import { readPrintineFunding } from "../printine-funding";
import type { AdminRecord } from "./auth";
import type { PaymentQuote, PaymentReview, PaymentResult } from "../printine-payments";

type Row = Record<string, unknown>;
type RequestIdentity = { id: string; order_id: string; order_no: string; fulfillment_order_id: string; external_order_id: string; app_id: string; environment: string; printine_order_id: string | null };
type Intent = { id: string; request_id: string; payload_json: string; state: string; response_json: string | null };
const identityColumns = "r.id,r.order_id,o.order_no,r.fulfillment_order_id,r.external_order_id,r.app_id,r.environment,r.printine_order_id";
const object = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const minor = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const version = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
export function requirePaymentAdmin(actor: AdminRecord) {
  if (actor.status !== "active" || !["owner", "admin"].includes(actor.role)) throw new PrintineApiError("Only store owners and admins can confirm Printine payments.", 403);
}
async function checkConnection(row: RequestIdentity, write = false, verified?: Awaited<ReturnType<typeof verifySavedConnection>>) {
  // The Gateway verifies the actual App key, scope and binding on every quote/payment.
  // A batch review refreshes this local identity once; paying does not add an introspection RPC per order.
  const connection = verified ?? connectionStatus();
  if (connection.appId !== row.app_id || connection.environment !== row.environment || row.environment !== "development") throw new PrintineApiError("Reconnect the Sandbox App that owns this fulfillment order.", 409);
  if (!connection.scopes?.includes(write ? "orders:write" : "orders:read")) throw new PrintineApiError("The connected Printine App does not have the required order permission.", 403);
}
function validQuote(value: unknown): value is PaymentQuote {
  if (!object(value) || typeof value.quote_id !== "string" || !value.quote_id || !version(value.quote_version) ||
    typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency) || !minor(value.amount_minor) || !minor(value.shipping_minor) || !minor(value.other_minor) || !Array.isArray(value.items) || !value.items.length || value.items.length > 10) return false;
  let total = value.shipping_minor + value.other_minor;
  for (const item of value.items) {
    if (!object(item) || typeof item.item_id !== "string" || !item.item_id || !version(item.quantity) || !minor(item.unit_amount_minor)) return false;
    total += item.quantity * item.unit_amount_minor;
    if (!Number.isSafeInteger(total)) return false;
  }
  return total === value.amount_minor;
}
async function reviewOne(row: RequestIdentity, actor: AdminRecord, verified: Awaited<ReturnType<typeof verifySavedConnection>>): Promise<PaymentReview> {
  const result: PaymentReview = { orderId: row.order_id, orderNo: row.order_no, fulfillmentOrderId: row.fulfillment_order_id, reference: row.external_order_id };
  try {
    if (!row.printine_order_id) throw new PrintineApiError("Printine has not accepted this fulfillment order yet. Retry submission from its detail page.", 409);
    await checkConnection(row, false, verified);
    const unresolved = getDb().prepare("SELECT id,quote_json FROM printine_payment_intents WHERE request_id=? AND state IN ('pending','unknown') ORDER BY updated_at DESC,id LIMIT 1").get(row.id) as { id: string; quote_json: string } | undefined;
    if (unresolved) {
      const quote: unknown = JSON.parse(unresolved.quote_json);
      if (!validQuote(quote)) throw new PrintineApiError("This earlier payment needs reconciliation with Printine before a new payment can be reviewed.", 409);
      return { ...result, intentId: unresolved.id, quote, resume: true };
    }
    const { data } = await (await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id)}/payment-quote`)).json() as { data?: Row };
    const funding = readPrintineFunding({ funding: data?.funding });
    if (!data || data.order_id !== row.printine_order_id || !version(data.order_version) || !funding) throw new PrintineApiError("Printine returned an invalid payment quote.", 502);
    // The quote read is authoritative but intentionally contains no design or recipient document.
    if (data.can_pay !== true) {
      const reasons: Record<string, string> = { automatic_funding: "This existing order uses automatic funding and cannot be paid again here.", awaiting_quote: "Awaiting Printine’s approved fulfillment quote.", already_paid: "This order has already been paid to Printine.", cancelled: "This fulfillment order has been cancelled.", review_required: "The fulfillment quote needs finance review.", execution_hold: "This order is on hold. Resolve the hold before payment." };
      throw new PrintineApiError(reasons[String(data.reason)] || "This order is not ready for manual payment. Refresh its Printine status.", 409);
    }
    if (funding.mode !== "manual" || funding.status !== "awaiting_payment" || !validQuote(data.quote)) throw new PrintineApiError("Printine returned an invalid payable quote.", 502);
    const quote = data.quote;
    if (funding.version !== quote.quote_version || funding.currency !== quote.currency || funding.required_minor !== quote.amount_minor) throw new PrintineApiError("The fulfillment quote changed. Review it again.", 409);
    const db = getDb();
    const intent = databaseTransaction(db, () => {
      const existing = db.prepare("SELECT id,payload_json FROM printine_payment_intents WHERE request_id=? AND quote_id=? AND quote_version=? AND order_version=?").get(row.id, quote.quote_id, quote.quote_version, data.order_version as number) as { id: string; payload_json: string } | undefined;
      if (existing) {
        const payload = JSON.parse(existing.payload_json) as Row;
        if (payload.currency !== quote.currency || payload.amount_minor !== quote.amount_minor) throw new PrintineApiError("The quote identity changed unexpectedly. Reconcile with Printine.", 409);
        return existing;
      }
      const id = "pay_" + randomUUID(), key = "payment_" + randomUUID();
      const payload = JSON.stringify({ request_key: key, quote_id: quote.quote_id, expected_version: quote.quote_version, expected_order_version: data.order_version, currency: quote.currency, amount_minor: quote.amount_minor });
      db.prepare("INSERT INTO printine_payment_intents(id,request_id,quote_id,quote_version,order_version,currency,amount_minor,request_key,payload_json,quote_json,actor_id,actor_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,unixepoch('now'),unixepoch('now'))").run(id, row.id, quote.quote_id, quote.quote_version, data.order_version as number, quote.currency, quote.amount_minor, key, payload, JSON.stringify(quote), actor.id, actor.name);
      return { id, payload_json: payload };
    });
    return { ...result, intentId: intent.id, quote };
  } catch (cause) { return { ...result, error: cause instanceof Error ? cause.message : "The fulfillment quote could not be loaded." }; }
}
export async function reviewPrintinePayments(actor: AdminRecord, orderIds: unknown, fulfillmentOrderId?: unknown): Promise<PaymentReview[]> {
  requirePaymentAdmin(actor);
  if (!Array.isArray(orderIds) || !orderIds.length || orderIds.length > 100 || new Set(orderIds).size !== orderIds.length || orderIds.some(id => typeof id !== "string" || !/^ord_[a-f0-9-]{36}$/.test(id))) throw new PrintineApiError("Select up to 100 valid orders.", 400);
  if (fulfillmentOrderId !== undefined && (typeof fulfillmentOrderId !== "string" || !/^fo_[a-f0-9-]{36}$/.test(fulfillmentOrderId))) throw new PrintineApiError("Choose a valid fulfillment order.", 400);
  const db = getDb();
  const rows = db.prepare(`SELECT ${identityColumns} FROM printine_order_requests r JOIN demo_orders o ON o.id=r.order_id WHERE r.order_id IN (${orderIds.map(() => "?").join(",")}) ${fulfillmentOrderId ? "AND r.fulfillment_order_id=?" : ""} ORDER BY o.created_at,r.id`).all(...orderIds as string[], ...(fulfillmentOrderId ? [fulfillmentOrderId as string] : [])) as RequestIdentity[];
  const result: PaymentReview[] = new Array(rows.length); let next = 0;
  const verified = rows.length ? await verifySavedConnection() : undefined;
  async function work() { while (next < rows.length) { const index = next++; result[index] = await reviewOne(rows[index], actor, verified!); } }
  await Promise.all(Array.from({ length: Math.min(2, rows.length) }, work));
  for (const id of orderIds) if (!rows.some(row => row.order_id === id)) {
    const row = db.prepare("SELECT order_no FROM demo_orders WHERE id=?").get(id) as { order_no: string } | undefined;
    result.push({ orderId: id, orderNo: row?.order_no ?? id, fulfillmentOrderId: "", reference: "", error: "No Printine fulfillment request is available for this order." });
  }
  return result;
}
export async function payPrintineIntent(actor: AdminRecord, intentId: unknown, authorization: PaymentAuthorizationContext = {}): Promise<PaymentResult> {
  requirePaymentAdmin(actor);
  if (typeof intentId !== "string" || !/^pay_[a-f0-9-]{36}$/.test(intentId)) throw new PrintineApiError("Choose a valid reviewed payment.", 400);
  const db = getDb();
  const intent = db.prepare("SELECT id,request_id,payload_json,state,response_json FROM printine_payment_intents WHERE id=?").get(intentId) as Intent | undefined;
  if (!intent) throw new PrintineApiError("Reviewed payment not found. Reload the quote.", 404);
  const row = db.prepare(`SELECT ${identityColumns} FROM printine_order_requests r JOIN demo_orders o ON o.id=r.order_id WHERE r.id=?`).get(intent.request_id) as RequestIdentity;
  await checkConnection(row, true);
  if (intent.state === "succeeded") return { intentId, state: "succeeded" };
  const payload = JSON.parse(intent.payload_json) as Row;
  if (!beginAuthorizedPayment(actor, intentId, authorization, intent.payload_json, intent.request_id)) return { intentId, state: "succeeded" };
  try {
    const { data } = await (await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id!)}/payments`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": String(payload.request_key) }, body: intent.payload_json })).json() as { data?: Row };
    const funding = readPrintineFunding(data), receipt = data?.payment_receipt;
    if (!data || data.id !== row.printine_order_id || !funding || funding.status !== "captured" || funding.mode !== "manual" || !object(receipt) || typeof receipt.id !== "string" || !receipt.id || receipt.order_id !== row.printine_order_id || receipt.request_key !== payload.request_key || receipt.quote_id !== payload.quote_id || receipt.quote_version !== payload.expected_version || receipt.currency !== payload.currency || receipt.amount_minor !== payload.amount_minor || receipt.simulation !== true) throw new PrintineApiError("The payment response could not be verified. Retry this same payment to reconcile it.", 502);
    databaseTransaction(db, () => {
      reconcileFulfillmentPayment(row.order_id, row.fulfillment_order_id, data);
      db.prepare("UPDATE printine_payment_intents SET state='succeeded',response_json=?,last_error=NULL,updated_at=unixepoch('now') WHERE id=?").run(JSON.stringify(receipt), intentId);
    });
    return { intentId, state: "succeeded" };
  } catch (cause) {
    const state = cause instanceof PrintineApiError && cause.status >= 400 && cause.status < 500 && ![401, 403, 408, 429].includes(cause.status) ? "failed" : "unknown";
    const message = cause instanceof Error ? cause.message : "Payment could not be confirmed.";
    db.prepare("UPDATE printine_payment_intents SET state=?,last_error=?,updated_at=unixepoch('now') WHERE id=? AND state<>'succeeded'").run(state, message, intentId);
    const persisted = db.prepare("SELECT state FROM printine_payment_intents WHERE id=?").get(intentId) as { state: string };
    if (persisted.state === "succeeded") return { intentId, state: "succeeded" };
    safeQueueOrderNotification("fulfillment_failure", `${intentId}:${state}`, row.order_id);
    return { intentId, state, error: state === "unknown" ? `${message} Payment outcome is uncertain; retry this same request to reconcile it.` : message };
  }
}
