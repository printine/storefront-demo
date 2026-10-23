"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, ListTree, Plus, Search } from "lucide-react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { MENU_LOCATIONS, flattenMenu, type StoreMenu } from "@/lib/menus";

export function MenusManager() {
  const [menus, setMenus] = useState<StoreMenu[]>([]);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<{ menus: StoreMenu[] }>("/menus"), adminRequest<{ user: SessionUser }>("/me")])
      .then(([result, session]) => { if (active) { setMenus(result.menus); setActor(session.user); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load menus."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const visible = menus.filter((menu) => `${menu.title} ${menu.handle} ${flattenMenu(menu.items).map(({ item }) => item.label).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  if (sort) visible.sort((a, b) => a.title.localeCompare(b.title));
  return <section className="menus-page">
    <div className="head"><div><div className="admin-eyebrow">CONTENT · NAVIGATION</div><h1>Menus</h1><p className="muted">Help customers find their way around your shop.</p></div>{(actor?.role === "owner" || actor?.role === "admin") ? <Link className="btn primary" href="/admin/menus/new"><Plus size={16} /> Create menu</Link> : null}</div>
    {error ? <div className="menus-alert" role="alert">{error} <button className="btn" onClick={() => window.location.reload()}>Try again</button></div> : null}
    <div className="box menus-list">
      <div className="menus-toolbar"><div><ListTree size={18} /><strong>Your menus</strong><span>{menus.length}</span></div><label className="menus-search"><Search size={16} /><input aria-label="Search menus" placeholder="Search menus…" value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>
      {loading ? <div className="menus-empty" role="status">Loading menus…</div> : <div className="menus-table-wrap"><table className="menus-table"><thead><tr><th><button onClick={() => setSort(!sort)} aria-label="Sort menus by name">Menu {sort ? "↑" : "↕"}</button></th><th>Menu items</th><th>Displayed in</th><th><span className="menus-sr-only">Open menu</span></th></tr></thead><tbody>{visible.map((menu) => <tr key={menu.id}>
        <td><Link className="menus-title-link" href={`/admin/menus/${menu.id}`}>{menu.title}</Link><small>{flattenMenu(menu.items).length} {flattenMenu(menu.items).length === 1 ? "item" : "items"}{menu.protected ? " · Default menu" : ""}</small></td>
        <td><span className="menus-item-summary">{menu.items.length ? menu.items.map((item) => item.label).join(", ") : "No menu items"}</span></td>
        <td>{menu.placement ? <span className="menus-placement">{MENU_LOCATIONS[menu.placement]}</span> : <span className="muted">Not displayed</span>}</td>
        <td><Link className="menus-open" aria-label={`Open ${menu.title}`} href={`/admin/menus/${menu.id}`}><ArrowUpRight size={17} /></Link></td>
      </tr>)}</tbody></table>{!visible.length ? <div className="menus-empty">{query ? "No menus match your search." : "Create your first menu to get started."}</div> : null}</div>}
    </div>
    <p className="menus-list-hint">Main navigation, footer, and customer account menus are connected to your storefront. Changes appear after saving.</p>
  </section>;
}
