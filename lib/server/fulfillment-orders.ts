import type { DatabaseSync } from "node:sqlite";
import { getDb } from "./db";
import { readPrintineShippingSummary, type PrintineShippingSummary } from "../printine-shipments";
import { readPrintineFunding, type PrintineFunding } from "../printine-funding";

export type FulfillmentStatus = "unfulfilled" | "in_progress" | "on_hold" | "fulfilled" | "delivered" | "cancelled";
export type OrderFulfillmentStatus = FulfillmentStatus | "partially_fulfilled";
export type FulfillmentOrder = {
  id: string;
  orderId: string;
  provider: "store" | "printine";
  appId: string | null;
  environment: string | null;
  externalOrderId: string | null;
  status: FulfillmentStatus;
  shippingStatus?: PrintineShippingSummary["status"];
  funding?: PrintineFunding;
  reviewRequired: boolean;
  items: { index: number; quantity: number }[];
};

type GroupRow = {
  id: string; order_id: string; provider: "store" | "printine"; app_id: string | null;
  environment: string | null; external_order_id: string | null; fulfillment_status: FulfillmentStatus;
  delivered_at: number | null; review_required: number; remote_status: string | null; receipt_json: string | null;
};

function remoteStatus(status: string | null, funding: PrintineFunding | null): FulfillmentStatus {
  if (status === "cancelled") return "cancelled";
  if (status === "delivered") return "delivered";
  if (status === "shipped") return "fulfilled";
  if (status === "exception") return "on_hold";
  if (status === "created" && funding?.mode === "manual" && funding.status !== "captured") return "unfulfilled";
  if (["created", "production", "fulfillment"].includes(status ?? "")) return "in_progress";
  return "unfulfilled";
}

function readFulfillmentOrders(orderIds: string[], db: DatabaseSync, includeItems: boolean): Map<string, FulfillmentOrder[]> {
  const byOrder = new Map<string, FulfillmentOrder[]>();
  for (let offset = 0; offset < orderIds.length; offset += 80) {
    const ids = orderIds.slice(offset, offset + 80), placeholders = ids.map(() => "?").join(",");
    const rows = db.prepare(`SELECT f.*, r.remote_status, r.receipt_json FROM demo_fulfillment_orders f
      LEFT JOIN printine_order_requests r ON r.fulfillment_order_id = f.id
      WHERE f.order_id IN (${placeholders}) ORDER BY f.created_at, f.id`).all(...ids) as GroupRow[];
    const lines = includeItems ? db.prepare(`SELECT l.fulfillment_order_id, l.item_index, l.quantity FROM demo_fulfillment_order_lines l
      JOIN demo_fulfillment_orders f ON f.id = l.fulfillment_order_id
      WHERE f.order_id IN (${placeholders}) ORDER BY l.item_index`).all(...ids) as { fulfillment_order_id: string; item_index: number; quantity: number }[] : [];
    const byGroup = new Map<string, FulfillmentOrder["items"]>();
    for (const line of lines) {
      const items = byGroup.get(line.fulfillment_order_id) ?? [];
      items.push({ index: line.item_index, quantity: line.quantity });
      byGroup.set(line.fulfillment_order_id, items);
    }
    for (const row of rows) {
      const receipt: unknown = row.receipt_json ? JSON.parse(row.receipt_json) : null;
      const funding = row.provider === "printine" ? readPrintineFunding(receipt) : null;
      const groups = byOrder.get(row.order_id) ?? [];
      groups.push({
        id: row.id, orderId: row.order_id, provider: row.provider, appId: row.app_id,
        environment: row.environment, externalOrderId: row.external_order_id,
        status: row.provider === "store" ? row.delivered_at ? "delivered" : row.fulfillment_status : remoteStatus(row.remote_status, funding),
        shippingStatus: row.provider === "printine" ? readPrintineShippingSummary(receipt)?.status : undefined,
        ...(funding ? { funding } : {}),
        reviewRequired: Boolean(row.review_required), items: byGroup.get(row.id) ?? [],
      });
      byOrder.set(row.order_id, groups);
    }
  }
  return byOrder;
}

export function listFulfillmentOrdersForOrders(orderIds: string[], db: DatabaseSync = getDb()): Map<string, FulfillmentOrder[]> {
  return readFulfillmentOrders(orderIds, db, true);
}

export function listFulfillmentOrders(orderId: string, db: DatabaseSync = getDb()): FulfillmentOrder[] {
  return readFulfillmentOrders([orderId], db, true).get(orderId) ?? [];
}

export function storeFulfillmentOrder(orderId: string, db: DatabaseSync = getDb()) {
  return listFulfillmentOrders(orderId, db).find((group) => group.provider === "store") ?? null;
}

export function countUnfulfilledOrders(db: DatabaseSync = getDb()): number {
  const orders = db.prepare("SELECT id FROM demo_orders").all() as { id: string }[];
  const groups = readFulfillmentOrders(orders.map(order => order.id), db, false);
  return orders.filter(order => overallFulfillmentStatus(groups.get(order.id) ?? []) === "unfulfilled").length;
}

export function overallFulfillmentStatus(groups: FulfillmentOrder[]): OrderFulfillmentStatus {
  if (!groups.length) return "unfulfilled";
  if (groups.every(group => group.status === "cancelled")) return "cancelled";
  groups = groups.filter(group => group.status !== "cancelled");
  if (groups.every((group) => group.status === "delivered")) return "delivered";
  if (groups.every((group) => group.status === "delivered" || group.status === "fulfilled")) return "fulfilled";
  if (groups.some((group) => group.status === "on_hold")) return "on_hold";
  if (groups.some((group) => group.status === "delivered" || group.status === "fulfilled" || group.shippingStatus === "partially_shipped")) return "partially_fulfilled";
  if (groups.some((group) => group.status === "in_progress")) return "in_progress";
  return "unfulfilled";
}
