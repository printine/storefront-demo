"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ORDERS, labelStatus, money } from "@/lib/admin/mock-data";
import { Tag } from "@/components/admin/ui";
import type { FulfillmentStatus } from "@/lib/admin/types";

const TABS = ["All", "Unfulfilled", "In production", "Shipped", "Delivered", "Printine failed"] as const;

function tone(status: string) {
  if (["submitted", "in_production", "delivered", "paid"].includes(status)) return "green" as const;
  if (["failed", "exception"].includes(status)) return "red" as const;
  return "neutral" as const;
}

export default function OrdersPage() {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const [q, setQ] = useState("");

  const rows = useMemo(() => {
    return ORDERS.filter((order) => {
      const hay = `${order.orderNo} ${order.customerName} ${order.customerEmail} ${order.printineOrderId ?? ""} ${order.tracking ?? ""}`.toLowerCase();
      if (q && !hay.includes(q.toLowerCase())) return false;
      if (tab === "Unfulfilled") return order.fulfillment === "unfulfilled";
      if (tab === "In production") return order.fulfillment === "in_production";
      if (tab === "Shipped") return order.fulfillment === "shipped";
      if (tab === "Delivered") return order.fulfillment === "delivered";
      if (tab === "Printine failed") return order.printine === "failed";
      return true;
    });
  }, [tab, q]);

  const counts = {
    today: ORDERS.filter((o) => o.date === "Sep 16").length,
    production: ORDERS.filter((o) => o.fulfillment === "in_production").length,
    shipped: ORDERS.filter((o) => o.fulfillment === "shipped").length,
    failed: ORDERS.filter((o) => o.printine === "failed").length,
  };

  function exportOrders() {
    const quote = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
    const csv = [
      ["Order", "Date", "Customer", "Email", "Total", "Payment", "Printine", "Fulfillment"].map(quote).join(","),
      ...rows.map((order) => [order.orderNo, order.date, order.customerName, order.customerEmail, order.total, order.payment, order.printine, order.fulfillment].map(quote).join(",")),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "printine-demo-orders.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <section className="orders-page">
      <div className="head">
        <div>
          <div className="eyebrow">SALES <span>·</span> ORDER MANAGEMENT</div>
          <h1>Orders</h1>
          <div className="muted">Preview orders and their Printine fulfillment states.</div>
        </div>
        <button className="btn" onClick={exportOrders}>Export CSV <span aria-hidden="true">↗</span></button>
      </div>
      <div className="cards">
        <div className="card metric">
          <span className="muted">Orders today</span>
          <strong>{counts.today}</strong>
        </div>
        <div className="card metric">
          <span className="muted">In production</span>
          <strong>{counts.production}</strong>
        </div>
        <div className="card metric">
          <span className="muted">Shipped</span>
          <strong>{counts.shipped}</strong>
        </div>
        <div className="card metric">
          <span className="muted">Printine failed</span>
          <strong>{counts.failed}</strong>
        </div>
      </div>
      <div className="panel">
        <div className="toolbar" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {TABS.map((item) => (
            <button key={item} className={`btn ${tab === item ? "primary" : ""}`} onClick={() => setTab(item)}>
              {item}
            </button>
          ))}
          <input
            className="input search"
            style={{ marginLeft: "auto" }}
            placeholder="Search order, email, Printine ID, tracking"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="table-scroll"><table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Date</th>
              <th>Customer</th>
              <th>Total</th>
              <th>Payment</th>
              <th>Printine</th>
              <th>Fulfillment</th>
              <th>Delivery</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((order) => (
              <tr key={order.id} className="click-row" onClick={() => router.push(`/admin/orders/${order.id}`)}>
                <td>
                  <Link className="table-link" href={`/admin/orders/${order.id}`}>#{order.orderNo}</Link>
                </td>
                <td>{order.date}</td>
                <td>
                  {order.customerName}
                  {order.guest ? <div className="muted">Guest</div> : null}
                </td>
                <td>{money(order.total)}</td>
                <td>
                  <Tag>{labelStatus(order.payment)}</Tag>
                </td>
                <td>
                  <Tag tone={tone(order.printine)}>{labelStatus(order.printine)}</Tag>
                </td>
                <td>
                  <Tag tone={tone(order.fulfillment)}>{labelStatus(order.fulfillment as FulfillmentStatus)}</Tag>
                </td>
                <td>{order.delivery ? labelStatus(order.delivery) : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 ? <tr><td colSpan={8} className="empty-table">No orders match this search.</td></tr> : null}
          </tbody>
        </table></div>
      </div>
    </section>
  );
}
