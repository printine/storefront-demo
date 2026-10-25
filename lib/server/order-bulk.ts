import { safeQueueOrderNotification } from "./email-outbox";
import { databaseTransaction } from "./database-transaction";
import { randomUUID } from "node:crypto";
import { HOLD_REASONS } from "../order-fulfillment-options";
import { getDb } from "./db";
import { listDemoOrders, type DemoOrder } from "./demo-orders";
import { FulfillmentError, type FulfillmentStatus } from "./order-fulfillment";
import { readPrintineFunding, type PrintineFunding } from "../printine-funding";

export type AdminDemoOrder = DemoOrder & { tags: string[]; printineFunding: { fulfillmentOrderId: string; funding: PrintineFunding | null; submitted: boolean }[] };
export type BulkOrderAction =
  | { action: "add_tags"; orderIds: string[]; tags: string[] }
  | { action: "remove_tags"; orderIds: string[]; tags: string[] }
  | { action: "mark"; orderIds: string[]; status: FulfillmentStatus; reason?: string; detail?: string };

export function listDemoOrdersForAdmin(): AdminDemoOrder[] {
  const orders = listDemoOrders();
  const tags = getDb().prepare("SELECT order_id, tag FROM demo_order_tags ORDER BY created_at, tag").all() as { order_id: string; tag: string }[];
  const byOrder = new Map<string, string[]>();
  for (const row of tags) byOrder.set(row.order_id, [...(byOrder.get(row.order_id) ?? []), row.tag]);
  const funding = getDb().prepare(`SELECT f.order_id,f.id,r.printine_order_id,r.receipt_json FROM demo_fulfillment_orders f
    LEFT JOIN printine_order_requests r ON r.fulfillment_order_id=f.id
    WHERE f.provider='printine' ORDER BY f.created_at,f.id`).all() as { order_id: string; id: string; printine_order_id: string | null; receipt_json: string | null }[];
  const fundingByOrder = new Map<string, AdminDemoOrder["printineFunding"]>();
  for (const row of funding) {
    const entries = fundingByOrder.get(row.order_id) ?? [];
    entries.push({ fulfillmentOrderId: row.id, funding: readPrintineFunding(row.receipt_json ? JSON.parse(row.receipt_json) : null), submitted: Boolean(row.printine_order_id) });
    fundingByOrder.set(row.order_id, entries);
  }
  return orders.map((order) => ({ ...order, tags: byOrder.get(order.id) ?? [], printineFunding: fundingByOrder.get(order.id) ?? [] }));
}

export function getDemoOrderTags(orderId: string): string[] {
  return (getDb().prepare("SELECT tag FROM demo_order_tags WHERE order_id = ? ORDER BY created_at, tag").all(orderId) as { tag: string }[]).map((row) => row.tag);
}

export function bulkUpdateDemoOrders(actorName: string, input: BulkOrderAction): { updated: number; skipped: number } {
  const orderIds = input.orderIds;
  if (!orderIds.length || orderIds.length > 100 || new Set(orderIds).size !== orderIds.length || orderIds.some((id) => !/^ord_[a-f0-9-]{36}$/.test(id))) {
    throw new FulfillmentError("Select up to 100 valid orders.");
  }
  const tags = input.action === "mark" ? [] : [...new Map(input.tags.map((tag) => [tag.trim().toLowerCase(), tag.trim()])).values()];
  if (input.action !== "mark" && (!tags.length || tags.length > 10 || tags.some((tag) => !tag || tag.length > 40 || /[\x00-\x1f\x7f]/.test(tag)))) {
    throw new FulfillmentError("Enter 1–10 tags, each up to 40 characters.");
  }
  if (input.action === "mark" && input.status === "on_hold") {
    if (!HOLD_REASONS.includes(input.reason as typeof HOLD_REASONS[number])) throw new FulfillmentError("Choose a hold reason.");
    const detail = (input.detail ?? "").trim();
    if (detail.length > 500 || (input.reason === "Other" && !detail)) throw new FulfillmentError("Add a reason for Other, up to 500 characters.");
  }
  const db = getDb();
  let updated = 0;
  let skipped = 0;
  databaseTransaction(db, () => {
    const find = db.prepare(`SELECT o.order_no, f.id AS fulfillment_order_id, f.fulfillment_status, f.delivered_at
      FROM demo_orders o LEFT JOIN demo_fulfillment_orders f ON f.order_id = o.id AND f.provider = 'store'
      WHERE o.id = ?`);
    const record = db.prepare("INSERT INTO demo_order_fulfillment_events (id, order_id, fulfillment_order_id, actor_name, kind, title, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch('now'))");
    for (const orderId of orderIds) {
      const order = find.get(orderId) as { order_no: string; fulfillment_order_id: string | null; fulfillment_status: Exclude<FulfillmentStatus, "delivered"> | null; delivered_at: number | null } | undefined;
      if (!order) throw new FulfillmentError("A selected order no longer exists. Refresh the list.", 409);
      if (input.action === "add_tags") {
        const active = (db.prepare("SELECT COUNT(*) AS count FROM demo_order_tags WHERE order_id = ?").get(orderId) as { count: number }).count;
        const existing = db.prepare("SELECT tag FROM demo_order_tags WHERE order_id = ?").all(orderId) as { tag: string }[];
        const newTags = tags.filter((tag) => !existing.some((row) => row.tag.toLowerCase() === tag.toLowerCase()));
        if (active + newTags.length > 20) throw new FulfillmentError(`Order #${order.order_no} would exceed 20 tags.`, 409);
        for (const tag of newTags) db.prepare("INSERT INTO demo_order_tags (order_id, tag, created_at) VALUES (?, ?, unixepoch('now'))").run(orderId, tag);
        if (newTags.length) updated++; else skipped++;
      } else if (input.action === "remove_tags") {
        let changed = 0;
        for (const tag of tags) changed += Number(db.prepare("DELETE FROM demo_order_tags WHERE order_id = ? AND tag = ?").run(orderId, tag).changes);
        if (changed) updated++; else skipped++;
      } else {
        if (!order.fulfillment_order_id || !order.fulfillment_status) { skipped++; continue; }
        const groupId = order.fulfillment_order_id;
        const current = order.delivered_at ? "delivered" : order.fulfillment_status;
        if (current === input.status) { skipped++; continue; }
        const fail = (message: string): never => { throw new FulfillmentError(`Order #${order.order_no}: ${message}`, 409); };
        let kind: string;
        let title: string;
        let detail: string;
        if (input.status === "unfulfilled") {
          if (current === "on_hold") fail("release holds before marking unfulfilled.");
          db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'unfulfilled', fulfillment_resume_status = NULL, delivered_at = NULL WHERE id = ?").run(groupId);
          db.prepare("UPDATE demo_order_tracking SET voided_at = unixepoch('now') WHERE fulfillment_order_id = ? AND voided_at IS NULL").run(groupId);
          kind = "unfulfilled"; title = "Marked as unfulfilled"; detail = "Manual fulfillment was reset in a bulk action. Previous tracking remains in order history.";
        } else if (input.status === "in_progress") {
          if (current !== "unfulfilled") fail("only an unfulfilled order can be marked in progress.");
          db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'in_progress' WHERE id = ?").run(groupId);
          kind = "in_progress"; title = "Marked as in progress"; detail = "Store staff started manual fulfillment in a bulk action.";
        } else if (input.status === "on_hold") {
          if (current === "fulfilled" || current === "delivered") fail("a fulfilled order cannot be placed on hold.");
          db.prepare("INSERT INTO demo_order_fulfillment_holds (id, order_id, fulfillment_order_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, unixepoch('now'))")
            .run(`hold_${randomUUID()}`, orderId, groupId, input.reason!, (input.detail ?? "").trim());
          db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'on_hold', fulfillment_resume_status = ? WHERE id = ?").run(current, groupId);
          kind = "hold_added"; title = "Manual hold added"; detail = `Reason: ${input.reason}${input.detail?.trim() ? `\nDetails: ${input.detail.trim()}` : ""}`;
        } else if (input.status === "fulfilled") {
          if (current === "on_hold") fail("release holds before marking fulfilled.");
          if (current === "delivered") fail("a delivered order cannot be marked fulfilled.");
          db.prepare("UPDATE demo_fulfillment_orders SET fulfillment_status = 'fulfilled' WHERE id = ?").run(groupId);
          kind = "fulfilled"; title = "Marked as fulfilled"; detail = "Marked manually in a bulk action. No tracking information was added.";
        } else {
          if (current !== "fulfilled") fail("only a fulfilled order can be marked delivered.");
          db.prepare("UPDATE demo_fulfillment_orders SET delivered_at = unixepoch('now') WHERE id = ?").run(groupId);
          kind = "delivered"; title = "Marked as delivered"; detail = "Store staff recorded delivery in a bulk action.";
        }
        const eventId = `fve_${randomUUID()}`;
        record.run(eventId, orderId, groupId, actorName, kind, title, detail);
        safeQueueOrderNotification("fulfillment_update", eventId, orderId);
        updated++;
      }
    }
  });
  return { updated, skipped };
}
