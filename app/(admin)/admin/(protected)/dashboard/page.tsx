import { DashboardOperations } from "@/components/admin/DashboardOperations";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { money } from "@/lib/catalog";
import { Tag } from "@/components/admin/ui";
import { ADMIN_COOKIE, adminFromSessionToken } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { listDemoOrders } from "@/lib/server/demo-orders";
import { demoOrder } from "@/lib/server/admin-demo-data";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const actor = adminFromSessionToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!actor) redirect("/admin/login");
  const orders = listDemoOrders().map(order => actor.role === "viewer" ? demoOrder(order) : order);
  const unfulfilled = orders.filter((order) => order.fulfillmentStatus === "unfulfilled").length;
  const inProgress = orders.filter((order) => order.fulfillmentStatus === "in_progress").length;
  const onHold = orders.filter((order) => order.fulfillmentStatus === "on_hold").length;
  const partiallyFulfilled = orders.filter((order) => order.fulfillmentStatus === "partially_fulfilled").length;
  const cancelled = orders.filter((order) => order.fulfillmentStatus === "cancelled").length;
  const fulfilled = orders.filter((order) => order.fulfillmentStatus === "fulfilled" || order.fulfillmentStatus === "delivered").length;
  const fulfillmentLabels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", partially_fulfilled: "Partially fulfilled", fulfilled: "Fulfilled", delivered: "Delivered", cancelled: "Cancelled" } as const;
  const products = (getDb().prepare("SELECT COUNT(*) AS total FROM store_products").get() as { total: number }).total;
  return <section className="dashboard-page">
    <div className="head"><div><div className="eyebrow">OVERVIEW <span>·</span> DEMO WORKSPACE</div><h1>Dashboard</h1><p className="muted">Monitor orders, fulfillment, and your catalog.</p></div><Link className="btn" href="/admin/orders">View all orders <span aria-hidden="true">↗</span></Link></div>
    <div className="cards dashboard-metrics">
      <div className="card metric"><span className="muted">Total Orders</span><strong>{orders.length}</strong><small>Saved store checkouts</small></div>
      <div className="card metric"><span className="muted">Needs Fulfillment</span><strong>{unfulfilled + inProgress + onHold + partiallyFulfilled}</strong><small>{onHold} on hold</small></div>
      <div className="card metric"><span className="muted">Paid Orders</span><strong>{orders.filter((order) => order.paymentStatus === "paid").length}</strong><small>{orders.filter((order) => order.paymentStatus === "pending").length} awaiting payment</small></div>
      <div className="card metric"><span className="muted">Catalog Products</span><strong>{products}</strong><small>Products in this store</small></div>
    </div>
    <DashboardOperations />
    <div className="dashboard-grid"><div className="panel"><div className="panel-heading"><div><h2>Recent Orders</h2><p className="muted">The latest saved checkouts.</p></div><Link href="/admin/orders" className="text-link">See all orders <span aria-hidden="true">→</span></Link></div><div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Fulfillment</th></tr></thead><tbody>{orders.slice(0, 6).map((order) => <tr key={order.id}><td><Link className="table-link" href={`/admin/orders/${order.id}`}>#{order.orderNo}</Link><div className="cell-subtle">{order.date}</div></td><td>{order.address.firstName} {order.address.lastName}</td><td className="table-strong">{money(order.total)}</td><td><Tag tone={order.paymentStatus === "paid" ? "green" : order.paymentStatus === "pending" ? "amber" : "neutral"}>{order.paymentStatus === "paid" ? "Paid" : order.paymentStatus === "pending" ? "Pending" : order.paymentStatus === "expired" ? "Expired" : "Not required"}</Tag></td><td><Tag>{fulfillmentLabels[order.fulfillmentStatus]}</Tag></td></tr>)}{!orders.length ? <tr><td colSpan={5} className="empty-table">No orders yet.</td></tr> : null}</tbody></table></div></div><aside className="panel pulse-panel"><div className="panel-heading"><div><h2>Fulfillment Status</h2><p className="muted">Current store fulfillment progress.</p></div></div><div className="pulse-track" aria-label={`${fulfilled} of ${orders.length} fulfilled orders`}><span style={{ width: orders.length ? `${fulfilled / orders.length * 100}%` : "0%" }} /></div><div className="pulse-rows"><div><span><i className="pulse-dot production" /> Unfulfilled</span><strong>{unfulfilled}</strong></div><div><span><i className="pulse-dot shipped" /> In progress</span><strong>{inProgress}</strong></div><div><span><i className="pulse-dot attention" /> On hold</span><strong>{onHold}</strong></div><div><span><i className="pulse-dot production" /> Partially fulfilled</span><strong>{partiallyFulfilled}</strong></div><div><span><i className="pulse-dot shipped" /> Fulfilled</span><strong>{fulfilled}</strong></div><div><span><i className="pulse-dot cancelled" /> Cancelled</span><strong>{cancelled}</strong></div></div><Link className="pulse-link" href="/admin/orders">Review orders <span aria-hidden="true">↗</span></Link></aside></div>
  </section>;
}
