import { safeQueueOrderNotification } from "./email-outbox";
import { databaseTransaction } from "./database-transaction";
import { randomUUID } from "node:crypto";
import { HOLD_REASONS } from "../order-fulfillment-options";
import { getDb } from "./db";
import { storeFulfillmentOrder } from "./fulfillment-orders";

export type FulfillmentStatus = "unfulfilled" | "in_progress" | "on_hold" | "fulfilled" | "delivered";
export type TrackingEntry = { id: string; number: string; carrier: string };
export type FulfillmentHold = { id: string; reason: string; detail: string; createdAt: number };
export type OrderFulfillment = { status: FulfillmentStatus; holds: FulfillmentHold[]; tracking: TrackingEntry[] };
export type FulfillmentEvent = { id: string; actorName: string; kind: "unfulfilled" | "in_progress" | "hold_added" | "hold_released" | "fulfilled" | "delivered"; title: string; detail: string; createdAt: number };
export type FulfillmentAction =
  | { action: "unfulfilled" }
  | { action: "in_progress" }
  | { action: "hold"; reason: string; detail: string }
  | { action: "release"; holdIds: string[] }
  | { action: "fulfill"; tracking: { number: string; carrier: string }[] }
  | { action: "delivered" };

export class FulfillmentError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function getOrderFulfillment(orderId: string): OrderFulfillment | null {
  const db = getDb();
  const order = storeFulfillmentOrder(orderId, db);
  if (!order) return null;
  if (order.status === "cancelled") throw new FulfillmentError("Invalid manual fulfillment status.", 409);
  const holds = db.prepare("SELECT id, reason, detail, created_at FROM demo_order_fulfillment_holds WHERE fulfillment_order_id = ? AND released_at IS NULL ORDER BY created_at, id")
    .all(order.id) as { id: string; reason: string; detail: string; created_at: number }[];
  const tracking = db.prepare("SELECT id, tracking_number, carrier FROM demo_order_tracking WHERE fulfillment_order_id = ? AND voided_at IS NULL ORDER BY created_at, id")
    .all(order.id) as { id: string; tracking_number: string; carrier: string }[];
  return {
    status: order.status,
    holds: holds.map((row) => ({ id: row.id, reason: row.reason, detail: row.detail, createdAt: row.created_at })),
    tracking: tracking.map((row) => ({ id: row.id, number: row.tracking_number, carrier: row.carrier })),
  };
}

export function listFulfillmentEvents(orderId: string): FulfillmentEvent[] {
  const rows = getDb().prepare("SELECT id, actor_name, kind, title, detail, created_at FROM demo_order_fulfillment_events WHERE order_id = ? ORDER BY created_at DESC, rowid DESC")
    .all(orderId) as { id: string; actor_name: string; kind: FulfillmentEvent["kind"]; title: string; detail: string; created_at: number }[];
  return rows.map((row) => ({ id: row.id, actorName: row.actor_name, kind: row.kind, title: row.title, detail: row.detail, createdAt: row.created_at }));
}

export function changeOrderFulfillment(orderId: string, actorName: string, input: FulfillmentAction): OrderFulfillment {
  const db = getDb();
  databaseTransaction(db, () => {
    const order = db.prepare("SELECT id, fulfillment_status, fulfillment_resume_status, delivered_at FROM demo_fulfillment_orders WHERE order_id = ? AND provider = 'store'")
      .get(orderId) as { fulfillment_status: FulfillmentStatus; fulfillment_resume_status: "unfulfilled" | "in_progress" | null; delivered_at: number | null } | undefined;
    if (!order) throw new FulfillmentError("This order has no store-fulfilled items.", 409);
    const fulfillmentOrderId = (order as typeof order & { id: string }).id;
    const event = db.prepare("INSERT INTO demo_order_fulfillment_events (id, order_id, fulfillment_order_id, actor_name, kind, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch('now'))");
    const record = (kind: FulfillmentEvent["kind"], title: string, detail: string) => {
      const eventId = `fve_${randomUUID()}`;
      event.run(eventId, orderId, fulfillmentOrderId, actorName, kind, title, detail);
      safeQueueOrderNotification(kind === "fulfilled" && input.action === "fulfill" && input.tracking.length ? "shipping" : "fulfillment_update", eventId, orderId, { fulfillmentOrderId });
    };

    if (input.action === "unfulfilled") {
      if (order.fulfillment_status === "on_hold") throw new FulfillmentError("Release all holds before marking this order unfulfilled.", 409);
      if (order.fulfillment_status === "unfulfilled") throw new FulfillmentError("This order is already unfulfilled.", 409);
      db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'unfulfilled', fulfillment_resume_status = NULL, delivered_at = NULL WHERE id = ?").run(fulfillmentOrderId);
      db.prepare("UPDATE demo_order_tracking SET voided_at = unixepoch('now') WHERE fulfillment_order_id = ? AND voided_at IS NULL").run(fulfillmentOrderId);
      record("unfulfilled", "Marked as unfulfilled", "Manual fulfillment was reset. Previous tracking remains in order history.");
    } else if (input.action === "in_progress") {
      if (order.fulfillment_status !== "unfulfilled") throw new FulfillmentError("Only an unfulfilled order can be marked in progress.", 409);
      db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'in_progress' WHERE id = ?").run(fulfillmentOrderId);
      record("in_progress", "Marked as in progress", "Store staff started manual fulfillment for this order.");
    } else if (input.action === "hold") {
      if (order.fulfillment_status === "fulfilled") throw new FulfillmentError("A fulfilled order cannot be placed on hold.", 409);
      if (!HOLD_REASONS.includes(input.reason as typeof HOLD_REASONS[number])) throw new FulfillmentError("Choose a hold reason.");
      const detail = input.detail.trim();
      if (detail.length > 500 || (input.reason === "Other" && !detail)) throw new FulfillmentError("Add a reason for Other, up to 500 characters.");
      const activeCount = (db.prepare("SELECT COUNT(*) AS count FROM demo_order_fulfillment_holds WHERE fulfillment_order_id = ? AND released_at IS NULL").get(fulfillmentOrderId) as { count: number }).count;
      if (activeCount >= 20) throw new FulfillmentError("Release an existing hold before adding another.", 409);
      db.prepare("INSERT INTO demo_order_fulfillment_holds (id, order_id, fulfillment_order_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, unixepoch('now'))")
        .run(`hold_${randomUUID()}`, orderId, fulfillmentOrderId, input.reason, detail);
      if (order.fulfillment_status !== "on_hold") db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'on_hold', fulfillment_resume_status = ? WHERE id = ?")
        .run(order.fulfillment_status, fulfillmentOrderId);
      record("hold_added", "Manual hold added", `Reason: ${input.reason}${detail ? `\nDetails: ${detail}` : ""}`);
    } else if (input.action === "release") {
      if (order.fulfillment_status !== "on_hold") throw new FulfillmentError("This order is not on hold.", 409);
      if (!input.holdIds.length || input.holdIds.length > 20 || new Set(input.holdIds).size !== input.holdIds.length || input.holdIds.some((id) => !/^hold_[a-f0-9-]{36}$/.test(id))) {
        throw new FulfillmentError("Select the holds to release.");
      }
      const placeholders = input.holdIds.map(() => "?").join(", ");
      const selected = db.prepare(`SELECT id, reason, detail FROM demo_order_fulfillment_holds WHERE fulfillment_order_id = ? AND released_at IS NULL AND id IN (${placeholders})`)
        .all(fulfillmentOrderId, ...input.holdIds) as { id: string; reason: string; detail: string }[];
      if (selected.length !== input.holdIds.length) throw new FulfillmentError("A selected hold has already changed. Refresh this order.", 409);
      db.prepare(`UPDATE demo_order_fulfillment_holds SET released_at = unixepoch('now') WHERE fulfillment_order_id = ? AND id IN (${placeholders})`).run(fulfillmentOrderId, ...input.holdIds);
      for (const hold of selected) record("hold_released", "Manual hold released", `Reason: ${hold.reason}${hold.detail ? `\nDetails: ${hold.detail}` : ""}`);
      const remaining = (db.prepare("SELECT COUNT(*) AS count FROM demo_order_fulfillment_holds WHERE fulfillment_order_id = ? AND released_at IS NULL").get(fulfillmentOrderId) as { count: number }).count;
      if (!remaining) db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = ?, fulfillment_resume_status = NULL WHERE id = ?")
        .run(order.fulfillment_resume_status ?? "unfulfilled", fulfillmentOrderId);
    } else if (input.action === "delivered") {
      if (order.fulfillment_status !== "fulfilled" || order.delivered_at) throw new FulfillmentError("Only a fulfilled order can be marked delivered.", 409);
      db.prepare("UPDATE demo_fulfillment_orders SET delivered_at = unixepoch('now') WHERE id = ?").run(fulfillmentOrderId);
      record("delivered", "Marked as delivered", "Store staff recorded delivery for this order.");
    } else {
      if (order.fulfillment_status === "on_hold") throw new FulfillmentError("Release all holds before marking this order fulfilled.", 409);
      if (order.fulfillment_status === "fulfilled") throw new FulfillmentError("This order is already fulfilled.", 409);
      if (input.tracking.length > 10) throw new FulfillmentError("Add up to 10 tracking numbers.");
      const tracking = input.tracking.map((row) => ({ number: row.number.trim(), carrier: row.carrier.trim() }));
      if (tracking.some((row) => !row.number || !row.carrier || row.number.length > 120 || row.carrier.length > 80)) {
        throw new FulfillmentError("Each tracking number needs a carrier and must fit the length limits.");
      }
      if (new Set(tracking.map((row) => `${row.carrier.toLowerCase()}\0${row.number.toLowerCase()}`)).size !== tracking.length) {
        throw new FulfillmentError("Remove duplicate tracking numbers.");
      }
      db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'fulfilled' WHERE id = ?").run(fulfillmentOrderId);
      const insert = db.prepare("INSERT INTO demo_order_tracking (id, order_id, fulfillment_order_id, tracking_number, carrier, created_at) VALUES (?, ?, ?, ?, ?, unixepoch('now'))");
      for (const row of tracking) insert.run(`trk_${randomUUID()}`, orderId, fulfillmentOrderId, row.number, row.carrier);
      record("fulfilled", "Marked as fulfilled", tracking.length ? tracking.map((row) => `${row.carrier}: ${row.number}`).join("\n") : "No tracking information was added.");
    }
  });
  return getOrderFulfillment(orderId)!;
}
