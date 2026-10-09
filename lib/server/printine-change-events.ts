import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import { printineChangeLabels, readPrintineChanges, type PrintineChangeEvent } from "../printine-changes";

type Row = Record<string, unknown>;
type Action = PrintineChangeEvent["action"];
type Intent = { endpoint: string; payload_json: string; response_json: string; actor_name: string | null };
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const seconds = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) / 1000 : null;
function validChange(change: Row) {
  return typeof change.id === "string" && change.id.length <= 100 && change.id.length > 0 &&
    ["cancel_items", "change_recipient"].includes(String(change.type)) && Object.hasOwn(printineChangeLabels, String(change.status)) &&
    Number.isSafeInteger(change.request_version) && Number(change.request_version) > 0;
}

function record(requestId: string, change: Row, at: number | null, action: Action = "status", actorName: string | null = null, details: Row = {}) {
  if (!validChange(change) || at === null || at < 0) return;
  getDb().prepare(`INSERT INTO printine_change_events
    (id,request_id,change_id,request_version,type,status,action,actor_name,request_reason,result_reason,detail_json,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(request_id,change_id,request_version) DO UPDATE SET
    action=CASE WHEN excluded.action <> 'status' THEN excluded.action ELSE printine_change_events.action END,
    actor_name=COALESCE(printine_change_events.actor_name,excluded.actor_name),
    request_reason=COALESCE(excluded.request_reason,printine_change_events.request_reason),
    result_reason=COALESCE(excluded.result_reason,printine_change_events.result_reason),
    detail_json=CASE WHEN excluded.detail_json <> '{}' THEN excluded.detail_json ELSE printine_change_events.detail_json END`)
    .run(randomUUID(), requestId, String(change.id), Number(change.request_version), String(change.type), String(change.status), action, actorName,
      text(change.reason), text(change.result_reason), JSON.stringify(details), at);
}

// Revisions, rather than refresh time or delivery ID, identify the actual operation.
export function recordPrintineChange(requestId: string, change: Row) {
  if (!validChange(change)) return;
  const details: Row = {};
  if (Array.isArray(change.items)) details.items = change.items;
  if (change.recipient && typeof change.recipient === "object") details.recipient = change.recipient;
  record(requestId, { ...change, request_version: 1, status: "pending_review", result_reason: null }, seconds(change.created_at), "status", null, details);
  record(requestId, change, seconds(change.updated_at), "status", null, details);
}

export function recordPrintineChangeWebhook(requestId: string, event: Row) {
  const summary = readPrintineChanges(event.data), at = seconds(event.occurred_at);
  if (summary?.latest) record(requestId, summary.latest, at);
}

export function reconcilePrintineChangeEvents(requestId: string) {
  const db = getDb();
  const intents = db.prepare("SELECT endpoint,payload_json,response_json,actor_name FROM printine_change_intents WHERE request_id=? AND response_json IS NOT NULL ORDER BY created_at,rowid").all(requestId) as Intent[];
  for (const intent of intents) {
    const change = JSON.parse(intent.response_json) as Row;
    if (!validChange(change)) continue; // Validation failures are not fulfillment decisions.
    const payload = JSON.parse(intent.payload_json) as Row;
    const action: Action = intent.endpoint.endsWith("/confirm") ? "confirm" : intent.endpoint.endsWith("/withdraw") ? "withdraw" : "submit";
    recordPrintineChange(requestId, change);
    if (action === "submit") {
      record(requestId, { ...change, request_version: 1, status: "pending_review", reason: payload.reason, result_reason: null }, seconds(change.created_at), action, intent.actor_name);
    } else if (change.request_version === Number(payload.request_version) + 1) {
      record(requestId, change, seconds(change.updated_at), action, intent.actor_name);
    }
  }
  const request = db.prepare("SELECT printine_order_id,app_id,environment FROM printine_order_requests WHERE id=?").get(requestId) as { printine_order_id: string | null; app_id: string; environment: string };
  const events = db.prepare("SELECT payload_json FROM printine_received_events WHERE request_id=? ORDER BY order_version").all(requestId) as { payload_json: string }[];
  for (const saved of events) {
    const event = JSON.parse(saved.payload_json) as Row;
    if (request.printine_order_id && event.order_id === request.printine_order_id && event.app_id === request.app_id && event.environment === request.environment) recordPrintineChangeWebhook(requestId, event);
  }
}

export function listPrintineChangeEvents(orderId: string): PrintineChangeEvent[] {
  const db = getDb();
  const requests = db.prepare("SELECT id,receipt_json FROM printine_order_requests WHERE order_id=?").all(orderId) as { id: string; receipt_json: string | null }[];
  for (const request of requests) reconcilePrintineChangeEvents(request.id);
  const order = db.prepare("SELECT items_json FROM demo_orders WHERE id=?").get(orderId) as { items_json: string } | undefined;
  const items = JSON.parse(order?.items_json || "[]") as { title: string }[];
  const itemTitles = new Map<string, string>();
  for (const request of requests) {
    const receipt = JSON.parse(request.receipt_json || "{}") as Row;
    if (Array.isArray(receipt.items)) for (const item of receipt.items as Row[]) {
      const index = Number(item.external_item_id);
      if (Number.isSafeInteger(index) && items[index]) itemTitles.set(`${request.id}:${item.id}`, items[index].title);
    }
  }
  const rows = db.prepare(`SELECT e.*,r.external_order_id FROM printine_change_events e
    JOIN printine_order_requests r ON r.id=e.request_id WHERE r.order_id=? ORDER BY e.created_at DESC,e.request_version DESC,e.id`).all(orderId) as {
      id: string; request_id: string; change_id: string; request_version: number; type: PrintineChangeEvent["type"];
      status: string; action: Action; actor_name: string | null; request_reason: string | null; result_reason: string | null;
      external_order_id: string | null; detail_json: string; created_at: number;
    }[];
  return rows.map(row => {
    const details = JSON.parse(row.detail_json) as Row, lines: string[] = [];
    if (Array.isArray(details.items)) for (const item of details.items as Row[]) lines.push(`${itemTitles.get(`${row.request_id}:${item.item_id}`) || "Order item"} × ${item.quantity}`);
    if (details.recipient && typeof details.recipient === "object") {
      const recipient = details.recipient as Row;
      lines.push([recipient.name, recipient.address1, recipient.address2, recipient.city, recipient.province, recipient.postal_code, recipient.country_code].filter(text).join(" · "));
    }
    return { id: row.id, changeId: row.change_id, requestVersion: row.request_version, type: row.type, status: row.status, action: row.action,
      actorName: row.actor_name, requestReason: row.request_reason, resultReason: row.result_reason, externalOrderId: row.external_order_id, detail: lines.join("\n"), createdAt: row.created_at };
  });
}
