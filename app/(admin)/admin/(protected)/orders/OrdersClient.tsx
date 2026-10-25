"use client";

import { notifyOrderCountsChanged } from "@/lib/admin/order-counts";
import { orderPaymentLabels } from "@/lib/checkout-payment";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CalendarDays, ChevronDown, ClipboardList, Download, PackageX, Search, Tags, Wallet, X } from "lucide-react";
import { money } from "@/lib/catalog";
import { HOLD_REASONS } from "@/lib/order-fulfillment-options";
import type { AdminDemoOrder, BulkOrderAction } from "@/lib/server/order-bulk";
import type { DemoOrder } from "@/lib/server/demo-orders";
import type { FulfillmentStatus } from "@/lib/server/order-fulfillment";
import OrderListPeek, { type PeekKind, type PeekPosition } from "./OrderListPeek";
import PrintinePaymentDialog from "@/components/admin/PrintinePaymentDialog";
import { printineFundingLabels } from "@/lib/printine-funding";
import { useAdminReadOnly } from "@/components/admin/AdminAccess";

type DateRange = "all" | "today" | "week";
type SortOrder = "newest" | "oldest";
type StatusFilter = "all" | DemoOrder["fulfillmentStatus"];
const PAGE_SIZE = 20;
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const fulfillmentLabels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", partially_fulfilled: "Partially fulfilled", fulfilled: "Fulfilled", delivered: "Delivered", cancelled: "Cancelled" } as const;
const statusFilters = ["all", "unfulfilled", "in_progress", "on_hold", "partially_fulfilled", "fulfilled", "delivered", "cancelled"] as const;
const markStatuses: FulfillmentStatus[] = ["unfulfilled", "in_progress", "fulfilled", "on_hold", "delivered"];
type BulkMode = "add_tags" | "remove_tags" | "mark" | null;
type ActivePeek = { orderId: string; kind: PeekKind; position: PeekPosition; trigger: HTMLButtonElement };
type PaymentSelection = { orderIds: string[]; fulfillmentOrderId?: string };

function paymentLabel(entry: AdminDemoOrder["printineFunding"][number]) {
  if (!entry.funding) return entry.submitted ? "Quote pending" : "Not submitted";
  if (entry.funding.status === "reserved" && entry.funding.mode !== "manual") return "Automatic funds reserved";
  return printineFundingLabels[entry.funding.status] ?? "Payment status unavailable";
}

function placedAt(timestamp: number) {
  const date = new Date(timestamp * 1000);
  return { date: dateFormat.format(date), time: timeFormat.format(date) + " UTC", iso: date.toISOString() };
}

export function OrdersClient({ orders, now, canPay = false, attentionLabel }: { orders: AdminDemoOrder[]; now: number; canPay?: boolean; attentionLabel?: string }) {
  const readOnly = useAdminReadOnly();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [range, setRange] = useState<DateRange>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortOrder>("newest");
  const [page, setPage] = useState(1);
  const [peek, setPeek] = useState<ActivePeek | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<BulkMode>(null);
  const [markStatus, setMarkStatus] = useState<FulfillmentStatus>("unfulfilled");
  const [tagsText, setTagsText] = useState("");
  const [removeTags, setRemoveTags] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [bulkMessage, setBulkMessage] = useState("");
  const [payment, setPayment] = useState<PaymentSelection | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const todayStart = Math.floor(now / 86400) * 86400;
  const todayCount = orders.filter((order) => order.createdAt >= todayStart).length;
  const orderValue = orders.reduce((total, order) => total + order.total, 0);
  const needsFulfillment = orders.filter((order) => order.fulfillmentStatus !== "fulfilled" && order.fulfillmentStatus !== "delivered").length;
  const matchingOrders = useMemo(() => {
    const term = query.trim().toLowerCase();
    return orders.filter((order) => {
      if (range === "today" && order.createdAt < todayStart) return false;
      if (range === "week" && order.createdAt < now - 7 * 86400) return false;
      return !term || (order.orderNo + " " + order.address.firstName + " " + order.address.lastName + " " + order.email + " " + order.items.map((item) => item.title).join(" ")).toLowerCase().includes(term);
    });
  }, [orders, query, range, todayStart, now]);
  const rows = useMemo(() => matchingOrders
    .filter((order) => statusFilter === "all" || order.fulfillmentStatus === statusFilter)
    .sort((a, b) => sort === "newest" ? b.createdAt - a.createdAt : a.createdAt - b.createdAt), [matchingOrders, statusFilter, sort]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const visibleIds = visibleRows.map((order) => order.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
  const someVisibleSelected = visibleIds.some((id) => selected.includes(id));
  const selectedOrders = orders.filter((order) => selected.includes(order.id));
  const availableTags = [...new Set(selectedOrders.flatMap((order) => order.tags))].sort((a, b) => a.localeCompare(b));

  useEffect(() => { if (selectAllRef.current) selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected; }, [someVisibleSelected, allVisibleSelected]);
  useEffect(() => { const dialog = dialogRef.current; if (!dialog) return; if (mode && !dialog.open) dialog.showModal(); if (!mode && dialog.open) dialog.close(); }, [mode]);

  function toggleRow(id: string, checked: boolean) { setSelected((current) => checked ? [...current, id] : current.filter((value) => value !== id)); setBulkMessage(""); }
  function toggleVisible(checked: boolean) { setSelected((current) => checked ? [...new Set([...current, ...visibleIds])] : current.filter((id) => !visibleIds.includes(id))); setBulkMessage(""); }
  function openBulk(nextMode: Exclude<BulkMode, null>, status?: FulfillmentStatus) {
    setPeek(null); setBulkError(""); setBulkMessage(""); setTagsText(""); setRemoveTags([]); setReason(""); setDetail("");
    if (status) setMarkStatus(status);
    setMode(nextMode);
  }
  async function submitBulk(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected.length) return;
    const tags = mode === "add_tags" ? tagsText.split(/[,\n]/).map((tag) => tag.trim()).filter(Boolean) : removeTags;
    const action: BulkOrderAction = mode === "mark"
      ? { action: "mark", orderIds: selected, status: markStatus, reason, detail }
      : { action: mode!, orderIds: selected, tags };
    setBusy(true); setBulkError("");
    try {
      const response = await fetch("/api/admin/orders/bulk", { method: "POST", headers: { "Content-Type": "application/json", "x-printine-request": "1" }, body: JSON.stringify(action) });
      const result = await response.json() as { updated?: number; skipped?: number; error?: string };
      if (!response.ok) throw new Error(result.error || "Orders could not be updated.");
      notifyOrderCountsChanged();
      setMode(null); setSelected([]); setBulkMessage(`${result.updated ?? 0} ${result.updated === 1 ? "order" : "orders"} updated${result.skipped ? ` · ${result.skipped} unchanged` : ""}.`); router.refresh();
    } catch (cause) { setBulkError(cause instanceof Error ? cause.message : "Orders could not be updated."); }
    finally { setBusy(false); }
  }

  function exportOrders() {
    const quote = (value: string | number) => {
      const text = String(value);
      const safe = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = [
      ["Order", "Placed at (UTC)", "Order type", "Customer", "Email", "Items", "Subtotal", "Shipping", "Total", "Customer payment", "Printine payment", "Fulfillment", "Tags"].map(quote).join(","),
      ...rows.map((order) => [order.orderNo, placedAt(order.createdAt).iso, "Store demo", order.address.firstName + " " + order.address.lastName, order.email,
        order.items.reduce((total, item) => total + item.quantity, 0), order.subtotal, order.shipping, order.total,
        orderPaymentLabels[order.paymentStatus], order.printineFunding?.map(paymentLabel).join(" | ") || "Not applicable", fulfillmentLabels[order.fulfillmentStatus], order.tags.join(", ")].map(quote).join(",")),
    ].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = "store-orders.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function changeRange(value: DateRange) { setPeek(null); setRange(value); setPage(1); }
  function changeQuery(value: string) { setPeek(null); setQuery(value); setPage(1); }
  function changeStatus(value: StatusFilter) { setPeek(null); setStatusFilter(value); setPage(1); setSelected([]); setBulkMessage(""); }

  function togglePeek(event: React.MouseEvent<HTMLButtonElement>, order: DemoOrder, kind: PeekKind) {
    if (peek?.orderId === order.id && peek.kind === kind) { setPeek(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(kind === "customer" ? 350 : 420, window.innerWidth - 24);
    const estimatedHeight = kind === "customer" ? 360 : Math.min(470, 135 + order.items.length * 84);
    const visibleHeight = Math.min(estimatedHeight, window.innerHeight - 24);
    const top = window.innerHeight - rect.bottom >= visibleHeight + 12
      ? rect.bottom + 7
      : Math.max(12, Math.min(rect.top - visibleHeight - 7, window.innerHeight - visibleHeight - 12));
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    setPeek({ orderId: order.id, kind, position: { left, top, width }, trigger: event.currentTarget });
  }

  const peekOrder = peek ? orders.find((order) => order.id === peek.orderId) : null;
  const peekOrderCount = peekOrder ? orders.filter((order) => peekOrder.customerId ? order.customerId === peekOrder.customerId : !order.customerId && order.email.toLowerCase() === peekOrder.email.toLowerCase()).length : 0;

  return <><section className="orders-page">
    {attentionLabel ? <p className="taxonomy-alert">Needs Attention: {attentionLabel}. <Link href="/admin/orders">View all orders</Link></p> : null}
    <div className="head orders-page__head">
      <div><div className="eyebrow">SALES <span>·</span> ORDER MANAGEMENT</div><h1>Orders</h1><p className="muted">Track shop orders, payment and fulfillment in one place.</p></div>
      <button className="btn orders-page__export" type="button" onClick={() => { setPeek(null); exportOrders(); }} disabled={readOnly || !rows.length}><Download size={15} aria-hidden="true" /> Export CSV</button>
    </div>
    <div className="orders-page__notice"><span className="orders-page__notice-dot" /><div><strong>Customer payment and Printine payment</strong><p>Customers are charged only when Stripe test payments are turned on in Settings, and an order goes to production only after Stripe confirms payment. Printine fulfillment is paid separately from your Sandbox test balance after you review and confirm its quote.</p></div></div>
    <div className="orders-page__metrics" aria-label="Order overview">
      <div className="orders-page__metric"><span>Total orders</span><ClipboardList size={18} aria-hidden="true" /><strong>{orders.length}</strong><small>Saved checkouts</small></div>
      <div className="orders-page__metric"><span>Placed today</span><CalendarDays size={18} aria-hidden="true" /><strong>{todayCount}</strong><small>Today in UTC</small></div>
      <div className="orders-page__metric"><span>Demo order value</span><Wallet size={18} aria-hidden="true" /><strong>{money(orderValue)}</strong><small>{orders.some((order) => order.paymentStatus === "paid") ? "Includes Stripe test payments" : "No payments collected"}</small></div>
      <div className="orders-page__metric"><span>Needs fulfillment</span><PackageX size={18} aria-hidden="true" /><strong>{needsFulfillment}</strong><small>Includes orders on hold</small></div>
    </div>
    <div className="panel orders-page__panel">
      <div className="orders-page__panel-heading"><div><h2>Order list</h2><p>{rows.length} {rows.length === 1 ? "order" : "orders"} shown</p></div></div>
      <div className="orders-page__controls">
        <div className="orders-page__tabs" role="group" aria-label="Filter orders by date">
          {([["all", "All dates"], ["today", "Today"], ["week", "Last 7 days"]] as const).map(([value, label]) => <button key={value} type="button" className={range === value ? "active" : ""} aria-pressed={range === value} onClick={() => changeRange(value)}>{label}</button>)}
        </div>
        <div className="orders-page__control-row"><label className="orders-page__search"><Search size={16} aria-hidden="true" /><input type="search" placeholder="Search orders, customers or products" aria-label="Search orders" value={query} onChange={(event) => changeQuery(event.target.value)} /></label><select aria-label="Sort orders" value={sort} onChange={(event) => { setPeek(null); setSort(event.target.value as SortOrder); setPage(1); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></div>
      </div>
      <div className="orders-page__status-tabs" role="group" aria-label="Filter orders by fulfillment status">
        {statusFilters.map((value) => {
          const label = value === "all" ? "All orders" : fulfillmentLabels[value];
          const count = value === "all" ? matchingOrders.length : matchingOrders.filter((order) => order.fulfillmentStatus === value).length;
          return <button key={value} type="button" className={statusFilter === value ? "active" : ""} aria-pressed={statusFilter === value} onClick={() => changeStatus(value)}><span>{label}</span><span className="orders-page__status-count">{count}</span></button>;
        })}
      </div>
      {selected.length ? <div className="orders-page__bulkbar"><strong>{selected.length} selected</strong><button type="button" onClick={() => setSelected([])}>Clear</button><span className="orders-page__bulkbar-divider" />{canPay ? <button type="button" disabled={selected.length > 100} title={selected.length > 100 ? "Select up to 100 orders" : undefined} onClick={() => { setPeek(null); setPayment({ orderIds: [...selected] }); }}>Review Printine payments</button> : null}<button type="button" onClick={() => openBulk("add_tags")}><Tags size={14} /> Add tags</button><button type="button" onClick={() => openBulk("remove_tags")}><Tags size={14} /> Remove tags</button><details className="orders-page__bulk-menu"><summary>Mark as <ChevronDown size={14} /></summary><div>{markStatuses.map((status) => <button key={status} type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); openBulk("mark", status); }}>{fulfillmentLabels[status]}</button>)}</div></details></div> : null}
      {bulkMessage ? <p className="orders-page__bulk-message" role="status">{bulkMessage}</p> : null}
      <div className="table-scroll"><table><thead><tr><th scope="col" className="orders-page__select-cell"><input ref={selectAllRef} type="checkbox" aria-label="Select all orders on this page" checked={allVisibleSelected} disabled={readOnly || !visibleIds.length} onChange={(event) => toggleVisible(event.target.checked)} /></th><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Customer</th><th scope="col">Items</th><th scope="col">Total</th><th scope="col">Customer payment</th><th scope="col">Printine payment</th><th scope="col">Fulfillment</th><th scope="col" aria-label="View order" /></tr></thead><tbody>
        {visibleRows.map((order) => { const placed = placedAt(order.createdAt); const count = order.items.reduce((total, item) => total + item.quantity, 0); return <tr key={order.id}>
          <td className="orders-page__select-cell"><input type="checkbox" aria-label={`Select order ${order.orderNo}`} checked={selected.includes(order.id)} disabled={readOnly} onChange={(event) => toggleRow(order.id, event.target.checked)} /></td>
          <td><Link className="orders-page__order-link" href={"/admin/orders/" + order.id}>#{order.orderNo}</Link><div className="orders-page__subline">Store demo</div>{order.tags.length ? <div className="orders-page__tags">{order.tags.slice(0, 2).map((tag) => <span key={tag}>{tag}</span>)}{order.tags.length > 2 && <span>+{order.tags.length - 2}</span>}</div> : null}</td>
          <td><time dateTime={placed.iso} className="orders-page__date">{placed.date}<span>{placed.time}</span></time></td>
          <td><button className="orders-page__peek-trigger" type="button" aria-haspopup="dialog" aria-expanded={peek?.orderId === order.id && peek.kind === "customer"} aria-label={`View customer and shipping address for order ${order.orderNo}`} onClick={(event) => togglePeek(event, order, "customer")}><span><strong className="orders-page__customer">{order.address.firstName} {order.address.lastName}</strong><span className="orders-page__subline">{order.email} · {order.customerId ? "Account" : "Guest"}</span></span><ChevronDown size={14} aria-hidden="true" /></button></td>
          <td><button className="orders-page__peek-trigger" type="button" aria-haspopup="dialog" aria-expanded={peek?.orderId === order.id && peek.kind === "items"} aria-label={`View ${count} ${count === 1 ? "item" : "items"} in order ${order.orderNo}`} onClick={(event) => togglePeek(event, order, "items")}><span><strong>{count} {count === 1 ? "item" : "items"}</strong><span className="orders-page__subline">{order.items[0]?.title ?? "—"}{order.items.length > 1 ? " +" + (order.items.length - 1) + " more" : ""}</span></span><ChevronDown size={14} aria-hidden="true" /></button></td>
          <td><strong className="orders-page__amount">{money(order.total)}</strong></td>
          <td><span className={`orders-page__status orders-page__status--${order.paymentStatus === "paid" ? "fulfilled" : order.paymentStatus === "pending" ? "pending" : "neutral"}`}>{orderPaymentLabels[order.paymentStatus]}</span></td>
          <td>{readOnly && order.fulfillments?.some(group => group.provider === "printine") ? <span className="orders-page__subline">Hidden in demo</span> : order.printineFunding?.length ? order.printineFunding.map(entry => <div key={entry.fulfillmentOrderId} style={{ marginBlock: 5 }}>
            <span className={`orders-page__status orders-page__status--${entry.funding?.status === "captured" ? "fulfilled" : entry.funding?.mode === "manual" && ["awaiting_payment", "awaiting_funds", "awaiting_quote"].includes(entry.funding.status) ? "pending" : "neutral"}`}>{paymentLabel(entry)}</span>
            {canPay && entry.submitted && entry.funding?.mode === "manual" && !["captured", "voided"].includes(entry.funding.status) ? <div><button type="button" className="orders-page__peek-trigger" style={{ marginTop: 5, width: "auto", color: "#6253a3" }} onClick={() => { setPeek(null); setPayment({ orderIds: [order.id], fulfillmentOrderId: entry.fulfillmentOrderId }); }}>Review quote</button></div> : null}
          </div>) : <span className="orders-page__subline">Not applicable</span>}</td>
          <td><span className={`orders-page__status orders-page__status--${order.fulfillmentStatus}`}>{fulfillmentLabels[order.fulfillmentStatus]}</span>{order.fulfillments && order.fulfillments.length > 1 ? <span className="orders-page__subline">{order.fulfillments.length} fulfillment orders</span> : null}</td>
          <td><Link className="orders-page__view" href={"/admin/orders/" + order.id} aria-label={"View order " + order.orderNo}><ArrowRight size={16} aria-hidden="true" /></Link></td>
        </tr>; })}
        {!rows.length ? <tr><td colSpan={10} className="orders-page__empty"><ClipboardList size={26} aria-hidden="true" /><strong>{orders.length ? "No matching orders" : "No orders yet"}</strong><span>{orders.length ? "Try another status, date range or search term." : "Completed demo checkouts will appear here."}</span>{orders.length ? <button type="button" onClick={() => { changeQuery(""); changeRange("all"); changeStatus("all"); }}>Clear filters</button> : null}</td></tr> : null}
      </tbody></table></div>
      {rows.length > PAGE_SIZE ? <div className="orders-page__pagination"><span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, rows.length)} of {rows.length}</span><div><button type="button" disabled={currentPage === 1} onClick={() => { setPeek(null); setPage(currentPage - 1); }}>Previous</button><span>Page {currentPage} of {pageCount}</span><button type="button" disabled={currentPage === pageCount} onClick={() => { setPeek(null); setPage(currentPage + 1); }}>Next</button></div></div> : null}
    </div>
  </section>{peek && peekOrder ? <OrderListPeek order={peekOrder} kind={peek.kind} position={peek.position} orderCount={peekOrderCount} trigger={peek.trigger} onClose={() => setPeek(null)} /> : null}
  <dialog ref={dialogRef} className="orders-page__bulk-dialog" onClose={() => setMode(null)} aria-label={mode === "mark" ? `Mark ${selected.length} orders as ${fulfillmentLabels[markStatus]}` : mode === "add_tags" ? "Add tags to orders" : "Remove tags from orders"}>
    {mode && <form onSubmit={submitBulk}><div className="orders-page__bulk-dialog-head"><div><h2>{mode === "mark" ? `Mark as ${fulfillmentLabels[markStatus]}` : mode === "add_tags" ? "Add tags" : "Remove tags"}</h2><p>{selected.length} {selected.length === 1 ? "order" : "orders"} selected</p></div><button type="button" aria-label="Close" onClick={() => setMode(null)}><X size={18} /></button></div>
      <div className="orders-page__bulk-dialog-body">
        {mode === "add_tags" && <label>Tags<textarea value={tagsText} onChange={(event) => setTagsText(event.target.value)} rows={3} placeholder="Separate tags with commas or new lines" required /><small>Up to 10 tags, 40 characters each. Existing tags are kept.</small></label>}
        {mode === "remove_tags" && <>{availableTags.length ? <><p>Choose tags to remove from the selected orders.</p><div className="orders-page__remove-tags">{availableTags.map((tag) => <label key={tag}><input type="checkbox" checked={removeTags.includes(tag)} onChange={(event) => setRemoveTags((current) => event.target.checked ? [...current, tag] : current.filter((value) => value !== tag))} />{tag}</label>)}</div></> : <p>No tags are assigned to the selected orders.</p>}</>}
        {mode === "mark" && <><p>This updates the store&apos;s manual fulfillment status for all selected orders. If an order cannot make this transition, none of the selected orders change.</p>{markStatus === "on_hold" && <><label>Hold reason<select value={reason} onChange={(event) => setReason(event.target.value)} required><option value="">Select a reason</option>{HOLD_REASONS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label><label>Details {reason === "Other" ? "(required)" : "(optional)"}<textarea value={detail} onChange={(event) => setDetail(event.target.value)} rows={3} maxLength={500} required={reason === "Other"} placeholder="Add context for your team" /></label></>}{markStatus === "fulfilled" && <small>Tracking can be added to each order from its detail page.</small>}{markStatus === "delivered" && <small>Only orders already marked fulfilled can be marked delivered.</small>}</>}
        {bulkError && <p className="err" role="alert">{bulkError}</p>}
      </div><div className="orders-page__bulk-dialog-foot"><button className="btn" type="button" disabled={busy} onClick={() => setMode(null)}>Cancel</button><button className="btn primary" type="submit" disabled={busy || (mode === "remove_tags" && !removeTags.length)}>{busy ? "Saving…" : mode === "mark" ? `Mark as ${fulfillmentLabels[markStatus]}` : mode === "add_tags" ? "Add tags" : "Remove tags"}</button></div>
    </form>}
  </dialog>{payment && canPay ? <PrintinePaymentDialog key={payment.orderIds.join(",") + (payment.fulfillmentOrderId ?? "")} {...payment} onClose={() => setPayment(null)} /> : null}</>;
}
