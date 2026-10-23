"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, CheckCircle2, FileText, Plus, Search, X } from "lucide-react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { pageVisibility, type PagesResult } from "@/lib/pages";

export function PageDeleteDialog({ count, busy, error, close, remove }: { count: number; busy: boolean; error: string; close: () => void; remove: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog className="page-delete-dialog" ref={ref} onCancel={(event) => { event.preventDefault(); if (!busy) close(); }} aria-labelledby="page-delete-title">
    <header><h2 id="page-delete-title">Delete {count === 1 ? "page" : `${count} pages`}?</h2><button className="menus-icon-button" aria-label="Close dialog" disabled={busy} onClick={close}><X size={19} /></button></header>
    <div><p>These pages will be permanently deleted. Their links will stop appearing in your storefront menus.</p><p className="muted">Uploaded files will stay in your Files library.</p>{error ? <p className="menus-alert" role="alert">{error}</p> : null}</div>
    <footer><button className="btn" disabled={busy} onClick={close}>Cancel</button><button className="btn page-delete-button" disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Delete"}</button></footer>
  </dialog>;
}
export function PagesManager() {
  const [result, setResult] = useState<PagesResult>({ pages: [], total: 0, page: 1, pageSize: 30 });
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [query, setQuery] = useState(""); const [search, setSearch] = useState("");
  const [visibility, setVisibility] = useState(""); const [sort, setSort] = useState("updated"); const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [message, setMessage] = useState(""); const [revision, setRevision] = useState(0);
  const [deleting, setDeleting] = useState(false); const [deleteError, setDeleteError] = useState("");
  const allCheck = useRef<HTMLInputElement>(null);
  useEffect(() => { const timer = setTimeout(() => { if (query.trim() !== search) { setLoading(true); setSearch(query.trim()); setPage(1); setSelected([]); } }, 250); return () => clearTimeout(timer); }, [query, search]);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ q: search, visibility, sort, page: String(page) });
    Promise.all([adminRequest<PagesResult>(`/pages?${params}`), adminRequest<{ user: SessionUser }>("/me")])
      .then(([data, session]) => { if (active) { setResult(data); setActor(session.user); setError(""); setSelected([]); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load pages."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, visibility, sort, page, revision]);
  useEffect(() => { if (allCheck.current) allCheck.current.indeterminate = selected.length > 0 && selected.length < result.pages.length; }, [selected, result.pages.length]);
  const canEdit = Boolean((actor?.role === "owner" || actor?.role === "admin"));
  function reload() { setLoading(true); setRevision((value) => value + 1); }
  function filter(value: string) { if (value === visibility) return; setVisibility(value); setPage(1); setSelected([]); setLoading(true); }
  async function bulk(action: "visible" | "hidden" | "delete") {
    setBusy(true); setError(""); setDeleteError(""); setMessage("");
    try {
      const data = await adminRequest<{ updated: number }>("/pages", { method: "PATCH", body: JSON.stringify({ action, pages: result.pages.filter((item) => selected.includes(item.id)).map(({ id, revision }) => ({ id, revision })), confirmDelete: action === "delete" }) });
      setMessage(`${data.updated} ${data.updated === 1 ? "page" : "pages"} ${action === "delete" ? "deleted" : action === "visible" ? "made visible" : "hidden"}.`); setDeleting(false); reload();
    } catch (cause) { const text = cause instanceof Error ? cause.message : "Unable to update pages."; if (action === "delete") setDeleteError(text); else setError(text); }
    finally { setBusy(false); }
  }
  return <section className="menus-page pages-page">
    <div className="head"><div><div className="admin-eyebrow">CONTENT · ONLINE STORE</div><h1>Pages</h1><p className="muted">Tell your story, share helpful information, and build trust.</p></div>{canEdit ? <Link className="btn primary" href="/admin/pages/new"><Plus size={16} /> Add page</Link> : null}</div>
    {error ? <div className="menus-alert" role="alert">{error} <button className="btn" onClick={reload}>Try again</button></div> : null}
    {message ? <div className="menus-success" role="status"><CheckCircle2 size={19} />{message}</div> : null}
    <div className="box pages-list">
      <div className="pages-list-heading"><div><FileText size={19} /><strong>Your pages</strong><span>{result.total}</span></div><Link href="/admin/menus">Manage navigation <ArrowUpRight size={14} /></Link></div>
      <div className="pages-tools"><div className="pages-tabs" aria-label="Filter pages">{[["", "All"], ["visible", "Visible"], ["hidden", "Hidden"], ["scheduled", "Scheduled"]].map(([value, label]) => <button key={value} aria-pressed={visibility === value} disabled={busy} onClick={() => filter(value)}>{label}</button>)}</div>
        <label className="menus-search"><Search size={16} /><input aria-label="Search pages" placeholder="Search pages…" value={query} onChange={(event) => { setQuery(event.target.value); }} /></label>
        <select className="input" aria-label="Sort pages" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); setLoading(true); }}><option value="updated">Recently updated</option><option value="title">Title A–Z</option></select>
      </div>
      {selected.length ? <div className="pages-bulk"><strong>{selected.length} selected</strong><button className="btn" disabled={busy || loading} onClick={() => bulk("visible")}>Make visible</button><button className="btn" disabled={busy || loading} onClick={() => bulk("hidden")}>Hide pages</button><button className="btn menus-danger" disabled={busy || loading} onClick={() => { setDeleteError(""); setDeleting(true); }}>Delete pages</button><button className="menus-icon-button" aria-label="Clear selection" disabled={busy} onClick={() => setSelected([])}><X size={16} /></button></div> : null}
      {loading ? <div className="menus-empty" role="status">Loading pages…</div> : result.pages.length ? <div className="pages-table-wrap"><table className="pages-table"><thead><tr>{canEdit ? <th className="pages-checkbox"><input type="checkbox" ref={allCheck} aria-label="Select all pages on this page" checked={selected.length === result.pages.length} onChange={(event) => setSelected(event.target.checked ? result.pages.map((item) => item.id) : [])} /></th> : null}<th>Title</th><th>Visibility</th><th>Last updated</th><th><span className="menus-sr-only">Preview</span></th></tr></thead><tbody>{result.pages.map((item) => {
        const status = pageVisibility(item);
        return <tr key={item.id} className={selected.includes(item.id) ? "is-selected" : ""}>{canEdit ? <td className="pages-checkbox"><input type="checkbox" aria-label={`Select ${item.title}`} disabled={busy} checked={selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /></td> : null}<td><Link className="menus-title-link" href={`/admin/pages/${item.id}`}>{item.title}</Link><small>{item.contentText || "No content yet"}</small></td><td><span className={`page-visibility ${status.toLowerCase()}`}><span />{status}</span>{status === "Scheduled" ? <small>{new Date(item.publishAt! * 1000).toLocaleString()}</small> : null}</td><td><span>{new Date(item.updatedAt * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span></td><td><Link className="menus-open" aria-label={`Preview ${item.title}`} href={`/pages/${encodeURIComponent(item.slug)}?preview=1`} target="_blank"><ArrowUpRight size={17} /></Link></td></tr>;
      })}</tbody></table></div> : <div className="pages-empty"><span className="pages-empty-icon"><FileText size={30} strokeWidth={1.4} /></span><h2>{search || visibility ? "No pages found" : "Make room for your story"}</h2><p>{search || visibility ? "Try another search or visibility filter." : "Create an About us page, a size guide, or answers your customers need."}</p>{canEdit && !search && !visibility ? <Link className="btn primary" href="/admin/pages/new"><Plus size={16} /> Add your first page</Link> : <button className="btn" onClick={() => { setQuery(""); filter(""); }}>Clear filters</button>}</div>}
      {result.total > result.pageSize ? <div className="pages-pagination"><span>{result.total} pages · Page {result.page} of {Math.ceil(result.total / result.pageSize)}</span><div><button className="btn" disabled={loading || result.page <= 1} onClick={() => { setPage(result.page - 1); setLoading(true); }}>Previous</button><button className="btn" disabled={loading || result.page * result.pageSize >= result.total} onClick={() => { setPage(result.page + 1); setLoading(true); }}>Next</button></div></div> : null}
    </div>
    <div className="pages-navigation-note"><span><FileText size={18} /></span><div><strong>A page is only the beginning</strong><p>After publishing, add it to your main or footer menu so customers can find it. <Link href="/admin/menus">Open Menus ↗</Link></p></div></div>
    {deleting ? <PageDeleteDialog count={selected.length} busy={busy} error={deleteError} close={() => setDeleting(false)} remove={() => bulk("delete")} /> : null}
  </section>;
}
