import { createHash } from "node:crypto";
import type { DemoOrder } from "./demo-orders";
import type { AdminDemoOrder } from "./order-bulk";
import type { FulfillmentEvent, OrderFulfillment } from "./order-fulfillment";

const alias = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 8).toUpperCase();

export function demoCustomer(customer: ReturnType<typeof import("./auth").publicCustomer>) {
  const label = alias(customer.id);
  return { id: customer.id, firstName: "Customer", lastName: label, email: `customer-${label.toLowerCase()}@example.invalid`,
    phone: "Hidden in demo", location: "Hidden in demo", status: customer.status, createdAt: customer.createdAt, lastLoginAt: null };
}

// Build an allowlisted projection, rather than spreading the original order. This also
// excludes future private fields, personalization text, previews and artwork URLs.
export function demoOrder(order: DemoOrder): DemoOrder {
  const label = alias(order.customerId || order.id);
  return {
    id: order.id, orderNo: `DEMO-${alias(order.id)}`, customerId: order.customerId,
    createdAt: order.createdAt, addressUpdatedAt: order.addressUpdatedAt, date: order.date,
    email: `customer-${label.toLowerCase()}@example.invalid`,
    address: { id: "demo-address", firstName: "Customer", lastName: label, phone: "Hidden in demo",
      country: order.address.country, address1: "Street address hidden in demo", address2: "", city: "Hidden", state: "Hidden", postal: "Hidden" },
    items: order.items.map(item => ({ title: item.title, variant: item.variant, quantity: item.quantity,
      unitPrice: item.unitPrice, previewLabel: "Personalized preview hidden", personalizationMode: item.personalizationMode })),
    subtotal: order.subtotal, shipping: order.shipping, total: order.total, shippingMethod: order.shippingMethod,
    status: order.status, fulfillmentStatus: order.fulfillmentStatus, paymentStatus: order.paymentStatus,
    ...(order.paidAt ? { paidAt: order.paidAt } : {}),
    fulfillments: order.fulfillments?.map(group => ({ id: group.id, provider: group.provider, status: group.status,
      items: group.items.map(item => ({ index: item.index, quantity: item.quantity })), tracking: [] })),
    timeline: [],
  };
}

export function demoAdminOrder(order: AdminDemoOrder): AdminDemoOrder {
  return { ...demoOrder(order), tags: [], printineFunding: [] };
}

export function demoFulfillment(value: OrderFulfillment | null): OrderFulfillment | null {
  return value ? { status: value.status, tracking: [], holds: value.holds.map(hold => ({ id: hold.id,
    reason: "Hidden in demo", detail: "Private fulfillment details are hidden in the public demo.", createdAt: hold.createdAt })) } : null;
}

export function demoFulfillmentEvents(events: FulfillmentEvent[]): FulfillmentEvent[] {
  const titles: Record<FulfillmentEvent["kind"], string> = { unfulfilled: "Marked as unfulfilled", in_progress: "Fulfillment started",
    hold_added: "Fulfillment placed on hold", hold_released: "Fulfillment hold released", fulfilled: "Order fulfilled", delivered: "Order delivered" };
  return events.map(event => ({ id: event.id, kind: event.kind, title: titles[event.kind], actorName: "Store staff",
    detail: "Private fulfillment details are hidden in the public demo.", createdAt: event.createdAt }));
}
