import Link from "next/link";
import { ORDERS, PRODUCTS, money } from "@/lib/admin/mock-data";
import { Tag } from "@/components/admin/ui";

const inProduction = ORDERS.filter((order) => order.fulfillment === "in_production").length;
const needsAttention = ORDERS.filter((order) => order.printine === "failed").length;
const shipped = ORDERS.filter((order) => order.fulfillment === "shipped" || order.fulfillment === "delivered").length;

export default function DashboardPage() {
  return (
    <section className="dashboard-page">
      <div className="head">
        <div>
          <div className="eyebrow">OVERVIEW <span>·</span> DEMO WORKSPACE</div>
          <h1>Dashboard</h1>
          <div className="muted">A clear view of your catalog, orders, and fulfillment.</div>
        </div>
        <Link className="btn" href="/admin/orders">View all orders <span aria-hidden="true">↗</span></Link>
      </div>

      <div className="dashboard-hero">
        <div className="hero-copy">
          <span className="hero-label"><span /> YOUR STORE TODAY</span>
          <h2>Everything moving,<br /><em>all in one place.</em></h2>
          <p>Follow orders from checkout to delivery and keep your catalog ready for what is next.</p>
          <div className="hero-actions">
            <Link className="btn hero-primary" href="/admin/orders">Manage orders <span aria-hidden="true">↗</span></Link>
            <Link className="hero-secondary" href="/admin/products">Explore catalog <span aria-hidden="true">→</span></Link>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true"><div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" /><div className="hero-glyph">p<span>✳</span></div></div>
      </div>

      <div className="cards dashboard-metrics">
        <div className="card metric"><span className="metric-icon violet">▦</span><span className="muted">Total orders</span><strong>{ORDERS.length}</strong><small>In this demo store</small></div>
        <div className="card metric"><span className="metric-icon blue">◌</span><span className="muted">In production</span><strong>{inProduction}</strong><small>Currently being made</small></div>
        <div className="card metric"><span className="metric-icon peach">↗</span><span className="muted">Shipped or delivered</span><strong>{shipped}</strong><small>On their way or arrived</small></div>
        <div className="card metric"><span className="metric-icon green">✳</span><span className="muted">Catalog products</span><strong>{PRODUCTS.length}</strong><small>Ready to sell</small></div>
      </div>

      <div className="dashboard-grid">
        <div className="panel">
          <div className="panel-heading"><div><span className="eyebrow">ACTIVITY</span><h2>Recent orders</h2><p className="muted">The latest orders in your store.</p></div><Link href="/admin/orders" className="text-link">See all orders <span aria-hidden="true">→</span></Link></div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Fulfillment</th></tr></thead>
              <tbody>{ORDERS.slice(0, 4).map((order) => (
                <tr key={order.id}><td><Link className="table-link" href={`/admin/orders/${order.id}`}>#{order.orderNo}</Link><div className="cell-subtle">{order.date}</div></td><td>{order.customerName}</td><td className="table-strong">{money(order.total)}</td><td><Tag tone={order.fulfillment === "in_production" || order.fulfillment === "delivered" ? "green" : order.printine === "failed" ? "red" : "neutral"}>{order.fulfillment.replaceAll("_", " ")}</Tag></td></tr>
              ))}</tbody>
            </table>
          </div>
        </div>
        <aside className="panel pulse-panel">
          <div className="panel-heading"><div><span className="eyebrow">FULFILLMENT</span><h2>Production pulse</h2><p className="muted">Where orders stand right now.</p></div></div>
          <div className="pulse-track" aria-label={`${inProduction} in production, ${shipped} shipped or delivered, ${needsAttention} needing attention`}><span style={{ width: `${(inProduction / ORDERS.length) * 100}%` }} /><span style={{ width: `${(shipped / ORDERS.length) * 100}%` }} /><span style={{ width: `${(needsAttention / ORDERS.length) * 100}%` }} /></div>
          <div className="pulse-rows"><div><span><i className="pulse-dot production" /> In production</span><strong>{inProduction}</strong></div><div><span><i className="pulse-dot shipped" /> Shipped / delivered</span><strong>{shipped}</strong></div><div><span><i className="pulse-dot attention" /> Needs attention</span><strong>{needsAttention}</strong></div></div>
          <Link className="pulse-link" href="/admin/orders">Review fulfillment <span aria-hidden="true">↗</span></Link>
        </aside>
      </div>
    </section>
  );
}
