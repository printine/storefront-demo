import Link from "next/link";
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

export const dynamic = "force-dynamic";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const actor = adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!actor) redirect("/admin/login");
  const order = getDemoOrderForAdmin((await params).id);
  if (!order) notFound();
  const note = getDemoOrderAdminNote(order.id)!;
  const comments = listDemoOrderComments(order.id);
  const fulfillment = getOrderFulfillment(order.id)!;
  const fulfillmentEvents = listFulfillmentEvents(order.id);
  const fulfillmentLabel = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", fulfilled: "Fulfilled", delivered: "Delivered" }[fulfillment.status];
  const tags = getDemoOrderTags(order.id);
  const created = new Date(order.createdAt * 1000);
  const placedDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(created);
  const placedTime = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(created) + " UTC";
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return <section className="order-page">
    <div className="head order-head"><div><Link className="back-link" href="/admin/orders">← Back to orders</Link><div className="eyebrow">STORE DEMO ORDER</div><h1>Order #{order.orderNo}</h1><p className="muted">Placed <time dateTime={created.toISOString()}>{placedDate} at {placedTime}</time> · {order.customerId ? "Account checkout" : "Guest checkout"}</p></div></div>
    <div className="order-page__state-grid" aria-label="Order status">
      <div><span>Order</span><strong>Saved</strong><small>Checkout recorded</small></div>
      <div><span>Payment</span><strong>Not charged</strong><small>Demo checkout</small></div>
      <div><span>Fulfillment</span><strong>{fulfillmentLabel}</strong><small>Manual store status · no Printine request</small></div>
    </div>
    <div className="editor"><div className="stack">
      <OrderFulfillment key={[fulfillment.status, ...fulfillment.holds.map((hold) => hold.id), ...fulfillment.tracking.map((row) => row.id)].join(":")} orderId={order.id} itemCount={order.items.reduce((sum, item) => sum + item.quantity, 0)} initialFulfillment={fulfillment} />
      <OrderItems orderId={order.id} items={order.items} />
      <div className="box"><h3>Totals</h3><div className="order-summary"><div><span>Subtotal</span><strong>{money(Math.round(order.subtotal * 100))}</strong></div><div><span>{order.shippingMethod} shipping</span><strong>{money(Math.round(order.shipping * 100))}</strong></div><div className="order-total"><span>Total · not charged</span><strong>{money(Math.round(order.total * 100))}</strong></div></div></div>
    <OrderTimeline orderId={order.id} actorName={actor.name} createdAt={order.createdAt} addressUpdatedAt={order.addressUpdatedAt} initialComments={comments} fulfillmentEvents={fulfillmentEvents} />
    </div><aside className="stack"><OrderNotes orderId={order.id} initialNote={note} /><div className="box"><h3>Tags</h3>{tags.length ? <div className="orders-page__tags">{tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : <p className="muted">No tags yet. Select this order on the order list to add tags.</p>}</div><div className="box"><h3>Customer</h3><b>{order.address.firstName} {order.address.lastName}</b><p>{order.email}<br />{order.customerId ? "Linked to customer account" : "Guest checkout"}</p></div><ShippingAddressEditor orderId={order.id} initialAddress={order.address} addressUpdatedAt={order.addressUpdatedAt} /></aside></div>
  </section>;
}
