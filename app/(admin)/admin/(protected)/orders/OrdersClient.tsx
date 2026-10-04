"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, CalendarDays, ClipboardList, Download, PackageX, Search, Wallet } from "lucide-react";
import { money } from "@/lib/catalog";
import type { DemoOrder } from "@/lib/server/demo-orders";

type DateRange = "all" | "today" | "week";
type SortOrder = "newest" | "oldest";
const PAGE_SIZE = 20;
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const fulfillmentLabels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", fulfilled: "Fulfilled" } as const;

function placedAt(timestamp: number) {
  const date = new Date(timestamp * 1000);
  return { date: dateFormat.format(date), time: timeFormat.format(date) + " UTC", iso: date.toISOString() };
}

export function OrdersClient({ orders, now }: { orders: DemoOrder[]; now: number }) {
  const [query, setQuery] = useState("");
  const [range, setRange] = useState<DateRange>("all");
  const [sort, setSort] = useState<SortOrder>("newest");
  const [page, setPage] = useState(1);
  const todayStart = Math.floor(now / 86400) * 86400;
  const todayCount = orders.filter((order) => order.createdAt >= todayStart).length;
  const orderValue = orders.reduce((total, order) => total + order.total, 0);
  const needsFulfillment = orders.filter((order) => order.fulfillmentStatus !== "fulfilled").length;
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return orders.filter((order) => {
      if (range === "today" && order.createdAt < todayStart) return false;
      if (range === "week" && order.createdAt < now - 7 * 86400) return false;
      return !term || (order.orderNo + " " + order.address.firstName + " " + order.address.lastName + " " + order.email + " " + order.items.map((item) => item.title).join(" ")).toLowerCase().includes(term);
    }).sort((a, b) => sort === "newest" ? b.createdAt - a.createdAt : a.createdAt - b.createdAt);
  }, [orders, query, range, sort, todayStart, now]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function exportOrders() {
    const quote = (value: string | number) => {
      const text = String(value);
      const safe = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = [
      ["Order", "Placed at (UTC)", "Order type", "Customer", "Email", "Items", "Subtotal", "Shipping", "Total", "Payment", "Fulfillment"].map(quote).join(","),
      ...rows.map((order) => [order.orderNo, placedAt(order.createdAt).iso, "Store demo", order.address.firstName + " " + order.address.lastName, order.email,
        order.items.reduce((total, item) => total + item.quantity, 0), order.subtotal, order.shipping, order.total,
        "Not charged", fulfillmentLabels[order.fulfillmentStatus]].map(quote).join(",")),
    ].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = "store-orders.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function changeRange(value: DateRange) { setRange(value); setPage(1); }
  function changeQuery(value: string) { setQuery(value); setPage(1); }

  return <section className="orders-page">
    <div className="head orders-page__head">
      <div><div className="eyebrow">SALES <span>·</span> ORDER MANAGEMENT</div><h1>Orders</h1><p className="muted">Track shop orders, payment and fulfillment in one place.</p></div>
      <button className="btn orders-page__export" type="button" onClick={exportOrders} disabled={!rows.length}><Download size={15} aria-hidden="true" /> Export CSV</button>
    </div>
    <div className="orders-page__notice"><span className="orders-page__notice-dot" /><div><strong>Demo checkouts</strong><p>These orders were saved locally. No payment was collected and no fulfillment was submitted.</p></div></div>
    <div className="orders-page__metrics" aria-label="Order overview">
      <div className="orders-page__metric"><span>Total orders</span><ClipboardList size={18} aria-hidden="true" /><strong>{orders.length}</strong><small>Saved checkouts</small></div>
      <div className="orders-page__metric"><span>Placed today</span><CalendarDays size={18} aria-hidden="true" /><strong>{todayCount}</strong><small>Today in UTC</small></div>
      <div className="orders-page__metric"><span>Demo order value</span><Wallet size={18} aria-hidden="true" /><strong>{money(orderValue)}</strong><small>No payments collected</small></div>
      <div className="orders-page__metric"><span>Needs fulfillment</span><PackageX size={18} aria-hidden="true" /><strong>{needsFulfillment}</strong><small>Includes orders on hold</small></div>
    </div>
    <div className="panel orders-page__panel">
      <div className="orders-page__panel-heading"><div><h2>Order list</h2><p>{rows.length} {rows.length === 1 ? "order" : "orders"} shown</p></div></div>
      <div className="orders-page__controls">
        <div className="orders-page__tabs" role="group" aria-label="Filter orders by date">
          {([["all", "All orders"], ["today", "Today"], ["week", "Last 7 days"]] as const).map(([value, label]) => <button key={value} type="button" className={range === value ? "active" : ""} aria-pressed={range === value} onClick={() => changeRange(value)}>{label}</button>)}
        </div>
        <div className="orders-page__control-row"><label className="orders-page__search"><Search size={16} aria-hidden="true" /><input type="search" placeholder="Search orders, customers or products" aria-label="Search orders" value={query} onChange={(event) => changeQuery(event.target.value)} /></label><select aria-label="Sort orders" value={sort} onChange={(event) => { setSort(event.target.value as SortOrder); setPage(1); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></div>
      </div>
      <div className="table-scroll"><table><thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Customer</th><th scope="col">Items</th><th scope="col">Total</th><th scope="col">Payment</th><th scope="col">Fulfillment</th><th scope="col" aria-label="View order" /></tr></thead><tbody>
        {visibleRows.map((order) => { const placed = placedAt(order.createdAt); const count = order.items.reduce((total, item) => total + item.quantity, 0); return <tr key={order.id}>
          <td><Link className="orders-page__order-link" href={"/admin/orders/" + order.id}>#{order.orderNo}</Link><div className="orders-page__subline">Store demo</div></td>
          <td><time dateTime={placed.iso} className="orders-page__date">{placed.date}<span>{placed.time}</span></time></td>
          <td><strong className="orders-page__customer">{order.address.firstName} {order.address.lastName}</strong><div className="orders-page__subline">{order.email} · {order.customerId ? "Account" : "Guest"}</div></td>
          <td><strong>{count} {count === 1 ? "item" : "items"}</strong><div className="orders-page__subline">{order.items[0]?.title ?? "—"}{order.items.length > 1 ? " +" + (order.items.length - 1) + " more" : ""}</div></td>
          <td><strong className="orders-page__amount">{money(order.total)}</strong></td>
          <td><span className="orders-page__status orders-page__status--neutral">Not charged</span></td>
          <td><span className={`orders-page__status orders-page__status--${order.fulfillmentStatus}`}>{fulfillmentLabels[order.fulfillmentStatus]}</span></td>
          <td><Link className="orders-page__view" href={"/admin/orders/" + order.id} aria-label={"View order " + order.orderNo}><ArrowRight size={16} aria-hidden="true" /></Link></td>
        </tr>; })}
        {!rows.length ? <tr><td colSpan={8} className="orders-page__empty"><ClipboardList size={26} aria-hidden="true" /><strong>{orders.length ? "No matching orders" : "No orders yet"}</strong><span>{orders.length ? "Try another date range or search term." : "Completed demo checkouts will appear here."}</span>{orders.length ? <button type="button" onClick={() => { changeQuery(""); changeRange("all"); }}>Clear filters</button> : null}</td></tr> : null}
      </tbody></table></div>
      {rows.length > PAGE_SIZE ? <div className="orders-page__pagination"><span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, rows.length)} of {rows.length}</span><div><button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage} of {pageCount}</span><button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</button></div></div> : null}
    </div>
  </section>;
}
