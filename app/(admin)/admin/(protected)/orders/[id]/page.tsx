import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { getDemoOrderForAdmin } from "@/lib/server/demo-orders";
import ShippingAddressEditor from "./ShippingAddressEditor";

export const dynamic = "force-dynamic";

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  if (!adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value)) redirect("/admin/login");
  const order = getDemoOrderForAdmin((await params).id);
  if (!order) notFound();
  const created = new Date(order.createdAt * 1000);
  const placedDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(created);
  const placedTime = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(created) + " UTC";
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return <section className="order-page">
    <div className="head order-head"><div><Link className="back-link" href="/admin/orders">← Back to orders</Link><div className="eyebrow">STORE DEMO ORDER</div><h1>Order #{order.orderNo}</h1><p className="muted">Placed <time dateTime={created.toISOString()}>{placedDate} at {placedTime}</time> · {order.customerId ? "Account checkout" : "Guest checkout"}</p></div></div>
    <div className="order-page__state-grid" aria-label="Order status">
      <div><span>Order</span><strong>Saved</strong><small>Checkout recorded</small></div>
      <div><span>Payment</span><strong>Not charged</strong><small>Demo checkout</small></div>
      <div><span>Fulfillment</span><strong>Not submitted</strong><small>No Printine request</small></div>
    </div>
    <div className="editor"><div className="stack">
      <div className="box"><h3>Order items</h3>{order.items.map((item, index) => <div className="order-item" key={`${item.title}-${index}`}><div className="order-thumbnail" aria-hidden="true">{item.previewUrl ? <img src={`/api/admin/orders/${encodeURIComponent(order.id)}/items/${index}/preview`} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : "✳"}</div><div><b>{item.title}</b><div className="muted">{item.variant}{item.personalizationMode === "full_custom" ? " · Full Custom" : ""}</div><p>{money(Math.round(item.unitPrice * 100))} × {item.quantity}</p></div><b>{money(Math.round(item.unitPrice * item.quantity * 100))}</b></div>)}</div>
      <div className="box"><h3>Totals</h3><div className="order-summary"><div><span>Subtotal</span><strong>{money(Math.round(order.subtotal * 100))}</strong></div><div><span>{order.shippingMethod} shipping</span><strong>{money(Math.round(order.shipping * 100))}</strong></div><div className="order-total"><span>Total · not charged</span><strong>{money(Math.round(order.total * 100))}</strong></div></div></div>
    <div className="box"><h3>Order activity</h3><div className="order-page__activity"><span className="order-page__activity-dot" /><div><strong>Demo checkout saved</strong><time dateTime={created.toISOString()}>{placedDate} · {placedTime}</time><p>The order was recorded for this store. No payment or fulfillment request was sent.</p></div></div></div>
    </div><aside className="stack"><div className="box"><h3>Customer</h3><b>{order.address.firstName} {order.address.lastName}</b><p>{order.email}<br />{order.customerId ? "Linked to customer account" : "Guest checkout"}</p></div><ShippingAddressEditor orderId={order.id} initialAddress={order.address} addressUpdatedAt={order.addressUpdatedAt} /></aside></div>
  </section>;
}
