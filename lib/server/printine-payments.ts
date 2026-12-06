import { safeQueueOrderNotification } from "./email-outbox";
import { createHash, randomUUID } from "node:crypto";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";
import { connectionStatus, printineRequest, verifySavedConnection, PrintineApiError } from "./printine";
import { beginAuthorizedPayment, type PaymentAuthorizationContext } from "./payment-security";
import { reconcileFulfillmentPayment } from "./printine-fulfillment";
import { readPrintineFunding } from "../printine-funding";
import type { AdminRecord } from "./auth";
import { isUnifiedPaymentQuote, paymentQuoteAmount, type PaymentQuote, type PaymentReview, type PaymentResult } from "../printine-payments";
import { canonicalPaymentQuote, frozenPaymentMatches, paymentBodyForQuote, quoteTime, validPaymentQuote } from "./fulfillment-payment-quote";

type Row = Record<string, unknown>;
type RequestIdentity = { id: string; order_id: string; order_no: string; fulfillment_order_id: string; external_order_id: string; app_id: string; environment: string; printine_order_id: string | null };
type Intent = { id: string; request_id: string; payload_json: string; quote_json: string; order_version: number; quote_id: string; quote_version: number; request_key: string; amount_minor: number; currency: string; state: string; response_json: string | null };
const identityColumns = "r.id,r.order_id,o.order_no,r.fulfillment_order_id,r.external_order_id,r.app_id,r.environment,r.printine_order_id";
const object = (value: unknown): value is Row => Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
function payableQuote(data: unknown, row: RequestIdentity): { quote: PaymentQuote; orderVersion: number } {
  if (!object(data) || data.order_id !== row.printine_order_id) throw new PrintineApiError("Printine returned an invalid payment quote.", 502);
  if (data.can_pay !== true) {
    const reasons: Record<string, string> = { automatic_funding: "This existing order uses automatic funding and cannot be paid again here.", awaiting_quote: "Awaiting Printine’s approved fulfillment quote.", already_paid: "This order has already been paid to Printine.", cancelled: "This fulfillment order has been cancelled.", review_required: "The fulfillment quote needs finance review.", execution_hold: "This order is on hold. Resolve the hold before payment.", quote_expired: "The fulfillment quote expired. Check for an updated quote before paying." };
    throw new PrintineApiError(reasons[String(data.reason)] || "This order is not ready for manual payment. Refresh its Printine status.", 409);
  }
  if (!validPaymentQuote(data.quote)) throw new PrintineApiError("Printine returned an invalid payable quote.", 502);
  const quote = data.quote;
  // Only trusted upstream responses select the contract. A malformed v2 never falls back to legacy.
  if (isUnifiedPaymentQuote(quote)) {
    if (!version(data.current_order_version) || !version(data.funding_version) || data.current_order_version !== quote.order_version || quote.order_id !== row.printine_order_id || data.reason !== null ||
      quoteTime(quote.published_at) > Date.now() || quoteTime(quote.expires_at) <= Date.now()) throw new PrintineApiError("The fulfillment quote expired or changed. Reload it and confirm the new quote.", 409);
    return { quote, orderVersion: data.current_order_version };
  }
  const funding = readPrintineFunding(data);
  if (data.pricing_contract_version === 2 || data.required_quote_revision === 2 || !version(data.order_version) || !funding || funding.review_required || funding.mode !== "manual" || funding.status !== "awaiting_payment") throw new PrintineApiError("Printine returned an invalid payable quote.", 502);
  if (funding.version !== quote.quote_version || funding.currency !== quote.currency || funding.required_minor !== quote.amount_minor) throw new PrintineApiError("The fulfillment quote changed. Review it again.", 409);
  return { quote, orderVersion: data.order_version };
}
async function reviewOne(row: RequestIdentity, actor: AdminRecord, verified: Awaited<ReturnType<typeof verifySavedConnection>>): Promise<PaymentReview> {
  const result: PaymentReview = { orderId: row.order_id, orderNo: row.order_no, fulfillmentOrderId: row.fulfillment_order_id, reference: row.external_order_id };
  try {
    if (!row.printine_order_id) throw new PrintineApiError("Printine has not accepted this fulfillment order yet. Retry submission from its detail page.", 409);
    await checkConnection(row, false, verified);
    const unresolved = getDb().prepare("SELECT id,quote_json FROM printine_payment_intents WHERE request_id=? AND state IN ('pending','unknown') ORDER BY updated_at DESC,id LIMIT 1").get(row.id) as { id: string; quote_json: string } | undefined;
    if (unresolved) {
      const quote: unknown = JSON.parse(unresolved.quote_json);
      if (!validPaymentQuote(quote)) throw new PrintineApiError("This earlier payment needs reconciliation with Printine before a new payment can be reviewed.", 409);
      return { ...result, intentId: unresolved.id, quote, resume: true };
    }
    const { data } = await (await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id)}/payment-quote`)).json() as { data?: Row };
    if (data?.order_id === row.printine_order_id && data.can_pay === false && data.reason === "quote_expired") {
      const quote = data.quote;
      const expiredQuoteId = quote === null && version(data.current_order_version) && version(data.funding_version)
        ? data.requote_quote_id
        : data.can_request_requote === true && validPaymentQuote(quote) && quote.currency === "CNY" &&
          (!isUnifiedPaymentQuote(quote) || quote.order_id === row.printine_order_id && quoteTime(quote.expires_at) <= Date.now()) ? quote.quote_id : null;
      if (typeof expiredQuoteId === "string" && /^[A-Za-z0-9._:-]{1,150}$/.test(expiredQuoteId)) {
        return { ...result, expiredQuoteId, error: "The fulfillment quote expired. Request a new quote before paying." };
      }
    }
    const { quote, orderVersion } = payableQuote(data, row), amount = paymentQuoteAmount(quote);
    const db = getDb();
    const intent = databaseTransaction(db, () => {
      if (db.prepare("SELECT 1 FROM printine_payment_intents WHERE request_id=? AND state IN ('pending','unknown') LIMIT 1").get(row.id)) throw new PrintineApiError("An earlier payment needs reconciliation. Reload this review to resume its original request.", 409);
      const existing = db.prepare("SELECT id,payload_json,quote_json FROM printine_payment_intents WHERE request_id=? AND quote_id=? AND quote_version=? AND order_version=?").get(row.id, quote.quote_id, quote.quote_version, orderVersion) as { id: string; payload_json: string; quote_json: string } | undefined;
      if (existing) {
        const payload = JSON.parse(existing.payload_json) as Row;
        if (!frozenPaymentMatches(quote, payload, orderVersion) || canonicalPaymentQuote(JSON.parse(existing.quote_json)) !== canonicalPaymentQuote(quote)) throw new PrintineApiError("The quote identity changed unexpectedly. Reconcile with Printine.", 409);
        return existing;
      }
      const id = "pay_" + randomUUID(), key = "payment_" + randomUUID();
      const payload = JSON.stringify(paymentBodyForQuote(quote, orderVersion, key));
      db.prepare("INSERT INTO printine_payment_intents(id,request_id,quote_id,quote_version,order_version,currency,amount_minor,request_key,payload_json,quote_json,actor_id,actor_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,unixepoch('now'),unixepoch('now'))").run(id, row.id, quote.quote_id, quote.quote_version, orderVersion, quote.currency, amount, key, payload, JSON.stringify(quote), actor.id, actor.name);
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
export async function requestPrintineRequote(actor: AdminRecord, orderId: unknown, fulfillmentOrderId: unknown, quoteId: unknown) {
  requirePaymentAdmin(actor);
  if (typeof orderId !== "string" || !/^ord_[a-f0-9-]{36}$/.test(orderId) ||
    typeof fulfillmentOrderId !== "string" || !/^fo_[a-f0-9-]{36}$/.test(fulfillmentOrderId) ||
    typeof quoteId !== "string" || !/^[A-Za-z0-9._:-]{1,150}$/.test(quoteId)) {
    throw new PrintineApiError("Choose a valid order and expired fulfillment quote.", 400);
  }
  const db = getDb();
  const row = db.prepare(`SELECT ${identityColumns} FROM printine_order_requests r JOIN demo_orders o ON o.id=r.order_id WHERE r.order_id=? AND r.fulfillment_order_id=?`)
    .get(orderId, fulfillmentOrderId) as RequestIdentity | undefined;
  if (!row?.printine_order_id) throw new PrintineApiError("Printine fulfillment order not found.", 404);
  await checkConnection(row, true, await verifySavedConnection());
  if (db.prepare("SELECT 1 FROM printine_payment_intents WHERE request_id=? AND state IN ('pending','unknown','succeeded') LIMIT 1").get(row.id)) {
    throw new PrintineApiError("Resolve the existing payment before requesting another quote.", 409);
  }
  const key = "requote." + createHash("sha256").update(JSON.stringify([row.printine_order_id, quoteId])).digest("hex");
  const result = await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id)}/requote-request`, {
    method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify({ quote_id: quoteId }),
  });
  const { data } = await result.json() as { data?: unknown };
  if (!object(data) || data.order_id !== row.printine_order_id || data.quote_id !== quoteId ||
    typeof data.request_id !== "string" || !data.request_id || typeof data.requested_at !== "string" ||
    !Number.isFinite(Date.parse(data.requested_at)) || (data.status !== "pending" && data.status !== "fulfilled") ||
    (data.status === "pending" ? data.fulfilled_quote_id !== null : typeof data.fulfilled_quote_id !== "string" || !data.fulfilled_quote_id)) {
    throw new PrintineApiError("The result could not be verified. Try requesting the same quote again.", 502);
  }
  return { status: data.status };
}

export async function payPrintineIntent(actor: AdminRecord, intentId: unknown, authorization: PaymentAuthorizationContext & { acceptedQuote?: unknown } = {}): Promise<PaymentResult> {
  requirePaymentAdmin(actor);
  if (typeof intentId !== "string" || !/^pay_[a-f0-9-]{36}$/.test(intentId)) throw new PrintineApiError("Choose a valid reviewed payment.", 400);
  const db = getDb();
  const intent = db.prepare("SELECT * FROM printine_payment_intents WHERE id=?").get(intentId) as Intent | undefined;
  if (!intent) throw new PrintineApiError("Reviewed payment not found. Reload the quote.", 404);
  const row = db.prepare(`SELECT ${identityColumns} FROM printine_order_requests r JOIN demo_orders o ON o.id=r.order_id WHERE r.id=?`).get(intent.request_id) as RequestIdentity;
  await checkConnection(row, true);
  if (intent.state === "succeeded") return { intentId, state: "succeeded" };
  const payload = JSON.parse(intent.payload_json) as Row;
  const quote: unknown = JSON.parse(intent.quote_json);
  if (!validPaymentQuote(quote) || !frozenPaymentMatches(quote, payload, intent.order_version) || payload.request_key !== intent.request_key ||
    quote.quote_id !== intent.quote_id || quote.quote_version !== intent.quote_version || quote.currency !== intent.currency || paymentQuoteAmount(quote) !== intent.amount_minor) throw new PrintineApiError("The frozen payment changed. Review its quote again.", 409);
  if (isUnifiedPaymentQuote(quote)) {
    if (quote.order_id !== row.printine_order_id) throw new PrintineApiError("The frozen quote belongs to another fulfillment order. Review it again.", 409);
    if (authorization.acceptedQuote !== true) throw new PrintineApiError("Explicitly confirm the reviewed fulfillment quote before paying.", 400);
    // Inflight requests must reconcile the original frozen facts before any new-operation eligibility guard.
    if (!["pending", "unknown"].includes(intent.state)) {
      const { data } = await (await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id!)}/payment-quote`)).json() as { data?: unknown };
      const latest = db.prepare("SELECT state FROM printine_payment_intents WHERE id=?").get(intentId) as { state: string };
      if (latest.state === "succeeded") return { intentId, state: "succeeded" };
      if (!["pending", "unknown"].includes(latest.state)) {
        const current = payableQuote(data, row);
        if (current.orderVersion !== intent.order_version || canonicalPaymentQuote(current.quote) !== canonicalPaymentQuote(quote) || quoteTime(quote.expires_at) <= Date.now()) throw new PrintineApiError("The fulfillment quote expired or changed. Reload it and confirm the new quote.", 409);
      }
    }
  }
  if (!beginAuthorizedPayment(actor, intentId, authorization, intent.payload_json, intent.request_id)) return { intentId, state: "succeeded" };
  try {
    const { data } = await (await printineRequest(`/v1/orders/${encodeURIComponent(row.printine_order_id!)}/payments`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": String(payload.request_key) }, body: intent.payload_json })).json() as { data?: Row };
    const funding = readPrintineFunding(data), receipt = data?.payment_receipt;
    if (!data || data.id !== row.printine_order_id || !funding || funding.status !== "captured" || funding.mode !== "manual" || !object(receipt) || typeof receipt.id !== "string" || !receipt.id || receipt.order_id !== row.printine_order_id || receipt.request_key !== payload.request_key || receipt.quote_id !== payload.quote_id || receipt.quote_version !== (payload.quote_version ?? payload.expected_version) || receipt.currency !== payload.currency || receipt.amount_minor !== payload.amount_minor || receipt.simulation !== true) throw new PrintineApiError("The payment response could not be verified. Retry this same payment to reconcile it.", 502);
    if (isUnifiedPaymentQuote(quote) && ["contract", "pricing_contract_version", "order_version", "quote_snapshot_hash"].some(key => Object.hasOwn(receipt, key) && receipt[key] !== payload[key])) throw new PrintineApiError("The payment receipt conflicts with the frozen fulfillment quote. Retry this same payment to reconcile it.", 502);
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
