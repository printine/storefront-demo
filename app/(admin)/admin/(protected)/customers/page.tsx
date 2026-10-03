"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { adminRequest } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";

type Customer = { id: string; firstName: string; lastName: string; email: string; phone: string; location: string; status: "active" | "disabled"; createdAt: number; lastLoginAt: number | null };

export default function CustomersPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const filtered = useMemo(() => rows.filter((c) => `${c.firstName} ${c.lastName} ${c.email} ${c.phone}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);

  useEffect(() => {
    adminRequest<{ customers: Customer[] }>("/customers").then((result) => setRows(result.customers)).catch((e) => setError(e instanceof Error ? e.message : "Unable to load customers.")).finally(() => setLoading(false));
  }, []);

  function exportCustomers() {
    const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csv = [
      ["Name", "Email", "Phone", "Location", "Status", "Registered at"].map(quote).join(","),
      ...filtered.map((c) => [`${c.firstName} ${c.lastName}`, c.email, c.phone, c.location, c.status, new Date(c.createdAt * 1000).toISOString()].map(quote).join(",")),
    ].join("\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "printine-customers.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return <section>
    <div className="head"><div><div className="eyebrow">SALES <span>·</span> PEOPLE</div><h1>Customers</h1><div className="muted">Real storefront accounts. Order history is still demo data and is not included here.</div></div><button className="btn" onClick={exportCustomers} disabled={!filtered.length}>Export CSV <span aria-hidden="true">↗</span></button></div>
    {error ? <p role="alert" style={{ color: "#b42318" }}>{error}</p> : null}
    <div className="panel"><div className="toolbar"><input className="input search" type="search" placeholder="Search customers" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <table><thead><tr><th>Customer</th><th>Email</th><th>Phone</th><th>Status</th><th>Registered</th></tr></thead><tbody>
        {filtered.map((c) => <tr key={c.id} className="click-row" onClick={() => router.push(`/admin/customers/${c.id}`)}><td><b>{c.firstName} {c.lastName}</b></td><td>{c.email}</td><td>{c.phone || "—"}</td><td><Tag tone={c.status === "active" ? "green" : "neutral"}>{c.status}</Tag></td><td>{new Date(c.createdAt * 1000).toLocaleDateString()}</td></tr>)}
        {loading ? <tr><td colSpan={5} className="empty-table">Loading customers…</td></tr> : null}
        {!loading && !filtered.length ? <tr><td colSpan={5} className="empty-table">{q ? "No customers match this search." : "No customers yet. New storefront registrations appear here."}</td></tr> : null}
      </tbody></table>
    </div>
  </section>;
}
