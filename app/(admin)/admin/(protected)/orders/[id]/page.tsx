import Link from "next/link";
import { orderPaymentDetails, orderPaymentLabels } from "@/lib/checkout-payment";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { getDemoOrderAdminNote, getDemoOrderForAdmin, listDemoOrderComments } from "@/lib/server/demo-orders";
import { getOrderFulfillment, listFulfillmentEvents } from "@/lib/server/order-fulfillment";
import { getDemoOrderTags } from "@/lib/server/order-bulk";
import OrderFulfillment from "./OrderFulfillment";
import OrderItems from "./OrderItems";
import OrderNotes from "./OrderNotes";
import OrderTimeline from "./OrderTimeline";
import ShippingAddressEditor from "./ShippingAddressEditor";
import PrintineFulfillment from "./PrintineFulfillment";
import { fulfillmentReceipt } from "@/lib/server/printine-fulfillment";
import { listFulfillmentOrders } from "@/lib/server/fulfillment-orders";
import { connectionStatus } from "@/lib/server/printine";
import { listPrintineChangeEvents } from "@/lib/server/printine-change-events";
import { demoOrder, demoFulfillment, demoFulfillmentEvents } from "@/lib/server/admin-demo-data";

export const dynamic = "force-dynamic";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const actor = adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!actor) redirect("/admin/login");
  const original = getDemoOrderForAdmin((await params).id);
  if (!original) notFound();
  const readOnly = actor.role === "viewer";
  const order = readOnly ? demoOrder(original) : original;
  const note = readOnly ? { text: "Private notes are hidden in the public demo.", updatedAt: null } : getDemoOrderAdminNote(order.id)!;
  const comments = readOnly ? [] : listDemoOrderComments(order.id);
  const rawFulfillment = getOrderFulfillment(order.id);
  const fulfillment = readOnly ? demoFulfillment(rawFulfillment) : rawFulfillment;
  const fulfillmentOrders = listFulfillmentOrders(order.id);
  const storeGroup = fulfillmentOrders.find((group) => group.provider === "store");
  const printineGroups = fulfillmentOrders.filter((group) => group.provider === "printine");
  const connectedPrintine = !readOnly && printineGroups.length ? connectionStatus() : null;
  const printine = readOnly ? null : fulfillmentReceipt(order.id);
  const rawEvents = listFulfillmentEvents(order.id);
  const fulfillmentEvents = readOnly ? demoFulfillmentEvents(rawEvents) : rawEvents;
  const printineChangeEvents = readOnly ? [] : listPrintineChangeEvents(order.id);
  const fulfillmentLabel = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", partially_fulfilled: "Partially fulfilled", fulfilled: "Fulfilled", delivered: "Delivered", cancelled: "Cancelled" }[order.fulfillmentStatus];
  const tags = readOnly ? [] : getDemoOrderTags(order.id);
  const created = new Date(order.createdAt * 1000);
  const placedDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(created);
  const placedTime = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(created) + " UTC";
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return <section className="order-page">
    <div className="head order-head"><div><Link className="back-link" href="/admin/orders">← Back to orders</Link><div className="eyebrow">STORE DEMO ORDER</div><h1>Order #{order.orderNo}</h1><p className="muted">Placed <time dateTime={created.toISOString()}>{placedDate} at {placedTime}</time> · {order.customerId ? "Account checkout" : "Guest checkout"}</p></div></div>
    <div className="order-page__state-grid" aria-label="Order status">
      <div><span>Order</span><strong>Saved</strong><small>Checkout recorded</small></div>
      <div><span>Customer payment</span><strong>{orderPaymentLabels[order.paymentStatus]}</strong><small>{orderPaymentDetails[order.paymentStatus]}</small></div>
      <div><span>Fulfillment</span><strong>{fulfillmentLabel}</strong><small>{fulfillmentOrders.length} {fulfillmentOrders.length === 1 ? "fulfillment order" : "fulfillment orders"} · status across all providers</small></div>
    </div>
    <div className="editor"><div className="stack">
      {printineGroups.map((group) => readOnly ? <div className="box" key={group.id}><h3>Printine fulfillment</h3><p>Status: {group.status.replaceAll("_", " ")}</p><p className="muted">Payment, synchronization and private fulfillment details are unavailable in the read-only demo.</p></div> : <PrintineFulfillment key={group.id} orderId={order.id} fulfillmentOrderId={group.id} externalOrderId={group.externalOrderId} requiredAppId={group.appId} requiredEnvironment={group.environment} connectedAppId={connectedPrintine?.appId ?? null} connectedEnvironment={connectedPrintine?.environment ?? null} canPay={actor.role === "owner" || actor.role === "admin"} items={group.items.map((entry) => ({ title: order.items[entry.index]?.title ?? "Order item", quantity: entry.quantity, index: entry.index }))} />)}
      {storeGroup && fulfillment && <OrderFulfillment key={[fulfillment.status, ...fulfillment.holds.map((hold) => hold.id), ...fulfillment.tracking.map((row) => row.id)].join(":")} orderId={order.id} items={storeGroup.items.map((entry) => ({ title: order.items[entry.index]?.title ?? "Order item", quantity: entry.quantity }))} initialFulfillment={fulfillment} reviewRequired={storeGroup.reviewRequired} />}
      <OrderItems orderId={order.id} items={order.items} />
      <div className="box"><h3>Totals</h3><div className="order-summary"><div><span>Subtotal</span><strong>{money(Math.round(order.subtotal * 100))}</strong></div><div><span>{order.shippingMethod} shipping</span><strong>{money(Math.round(order.shipping * 100))}</strong></div><div className="order-total"><span>Total · {order.paymentStatus === "paid" ? "paid with Stripe (test)" : order.paymentStatus === "not_required" ? "not charged" : "unpaid"}</span><strong>{money(Math.round(order.total * 100))}</strong></div></div></div>
    <OrderTimeline key={order.id} orderId={order.id} actorName={actor.name} createdAt={order.createdAt} addressUpdatedAt={order.addressUpdatedAt} initialComments={comments} fulfillmentEvents={fulfillmentEvents} printineChangeEvents={printineChangeEvents} />
    </div><aside className="stack"><OrderNotes orderId={order.id} initialNote={note} /><div className="box"><h3>Tags</h3>{tags.length ? <div className="orders-page__tags">{tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : <p className="muted">No tags yet. Select this order on the order list to add tags.</p>}</div><div className="box"><h3>Customer</h3><b>{order.address.firstName} {order.address.lastName}</b><p>{order.email}<br />{order.customerId ? "Linked to customer account" : "Guest checkout"}</p></div><ShippingAddressEditor orderId={order.id} initialAddress={order.address} addressUpdatedAt={order.addressUpdatedAt} lockedForPrintine={Boolean(printine)} /></aside></div>
  </section>;
}
