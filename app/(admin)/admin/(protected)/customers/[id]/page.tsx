"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";
import { money } from "@/lib/catalog";
import type { DemoOrder } from "@/lib/server/demo-orders";

type Customer = { id: string; firstName: string; lastName: string; email: string; phone: string; location: string; status: "active" | "disabled"; createdAt: number; lastLoginAt: number | null };
const fulfillmentLabels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", partially_fulfilled: "Partially fulfilled", fulfilled: "Fulfilled", delivered: "Delivered", cancelled: "Cancelled" } as const;

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [orders, setOrders] = useState<DemoOrder[]>([]);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", phone: "", location: "", status: "active" as Customer["status"] });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([adminRequest<{ customer: Customer; orders: DemoOrder[] }>(`/customers/${id}`), adminRequest<{ user: SessionUser }>("/me")])
      .then(([result, me]) => { setCustomer(result.customer); setForm(result.customer); setOrders(result.orders); setActor(me.user); })
      .catch((e) => setError(e instanceof Error ? e.message : "Unable to load customer."));
  }, [id]);

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<{ customer: Customer }>(`/customers/${id}`, { method: "PATCH", body: JSON.stringify(form) });
      setCustomer(result.customer); setForm(result.customer); setMessage("Customer saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save customer."); }
    finally { setBusy(false); }
  }
  const canEdit = actor?.role === "owner" || actor?.role === "admin";
  return <section>
    <div className="head"><div><button className="btn" onClick={() => router.push("/admin/customers")}>← Customers</button><h1 style={{ marginTop: 12 }}>{customer ? `${customer.firstName} ${customer.lastName}` : "Customer"}</h1><div className="muted">{customer?.email ?? "Loading…"}</div></div></div>
    {error ? <p role="alert" style={{ color: "#b42318" }}>{error}</p> : null}
    {message ? <p role="status" style={{ color: "#28765a" }}>{message}</p> : null}
    {customer ? <div className="editor"><div className="stack"><form className="box" onSubmit={save}>
      <h3>Customer profile</h3>
      <div className="field"><label htmlFor="first-name">First name</label><input id="first-name" className="input" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required disabled={!canEdit} /></div>
      <div className="field"><label htmlFor="last-name">Last name</label><input id="last-name" className="input" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required disabled={!canEdit} /></div>
      <div className="field"><label htmlFor="customer-email">Email</label><input id="customer-email" className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required disabled={!canEdit} /></div>
      <div className="field"><label htmlFor="customer-phone">Phone</label><input id="customer-phone" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} disabled={!canEdit} /></div>
      <div className="field"><label htmlFor="customer-location">Location</label><input id="customer-location" className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} disabled={!canEdit} /></div>
      <div className="field"><label htmlFor="customer-status">Status</label><select id="customer-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Customer["status"] })} disabled={!canEdit}><option value="active">Active</option><option value="disabled">Disabled</option></select></div>
      {canEdit ? <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save customer"}</button> : null}
    </form><div className="box"><h3>Orders ({orders.length})</h3>{orders.length ? <div className="table-scroll"><table><thead><tr><th>Order</th><th>Date</th><th>Total</th><th>Status</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id}><td><Link className="table-link" href={`/admin/orders/${order.id}`}>#{order.orderNo}</Link></td><td>{order.date}</td><td>{money(order.total)}</td><td><Tag>{fulfillmentLabels[order.fulfillmentStatus]}</Tag></td></tr>)}</tbody></table></div> : <p className="muted">No orders linked to this account yet.</p>}</div></div>
    <aside className="stack"><div className="box"><h3>Account</h3><Tag tone={customer.status === "active" ? "green" : "neutral"}>{customer.status}</Tag><p className="muted">Registered {new Date(customer.createdAt * 1000).toLocaleString()}</p><p className="muted">Last login: {customer.lastLoginAt ? new Date(customer.lastLoginAt * 1000).toLocaleString() : "Never"}</p><p className="muted">ID: {customer.id}</p></div></aside></div> : null}
  </section>;
}
