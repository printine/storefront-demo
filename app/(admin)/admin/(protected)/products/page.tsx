"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LayoutGrid, Table2 } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";
import { Tag } from "@/components/admin/ui";
import { ProductCover } from "@/components/admin/ProductCover";
import { useAdminReadOnly } from "@/components/admin/AdminAccess";

const sourceLabel = { model: "Printine model", design_product: "Design work", manual: "Manual" };
const modeLabel = { full_custom: "Full Custom", easy_customize: "Easy Customize", ready_to_buy: "Ready to buy", standard: "Standard" };
const viewKey = "printine-admin-products-view";
type View = "table" | "grid";
const startingPrice = (product: StoreProduct) => {
  const prices = product.variants.map(variant => variant.priceCents).filter((price): price is number => price !== null);
  return prices.length ? `$${(Math.min(...prices) / 100).toFixed(2)}` : "Set price";
};

export default function ProductsPage() {
  const readOnly = useAdminReadOnly();
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [query, setQuery] = useState("");
  const [experience, setExperience] = useState<StoreProduct["customizationMode"] | "all">("all");
  const [status, setStatus] = useState<StoreProduct["status"] | "all">("all");
  const [view, setView] = useState<View>("table");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    adminRequest<{ products: StoreProduct[] }>("/products").then(result => {
      if (!active) return;
      try { if (localStorage.getItem(viewKey) === "grid") setView("grid"); } catch { /* Storage may be disabled. */ }
      setProducts(result.products);
    }).catch(cause => { if (active) setError(cause.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const rows = useMemo(() => products.filter(product =>
    (experience === "all" || product.customizationMode === experience) &&
    (status === "all" || product.status === status) &&
    `${product.title} ${product.slug} ${product.variants.map(item => item.sku).join(" ")}`.toLowerCase().includes(query.toLowerCase())
  ), [products, query, experience, status]);
  const hasFilters = Boolean(query || experience !== "all" || status !== "all");
  const clearFilters = () => { setQuery(""); setExperience("all"); setStatus("all"); };
  const changeView = (next: View) => {
    setView(next);
    try { localStorage.setItem(viewKey, next); } catch { /* Switching still works without persistence. */ }
  };
  const empty = products.length ? "No matching products. Adjust your search or filters." : "No products yet. Choose a source to add one.";

  return <section className="products-page">
    <div className="head"><div><div className="eyebrow">CATALOG <span>·</span> STORE PRODUCTS</div><h1>Products</h1><p className="muted">One product library for Printine models, design works, and regular products.</p></div>{!readOnly ? <Link className="btn primary" href="/admin/products/new">+ Add product</Link> : null}</div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    <div className="panel">
      <div className="toolbar products-toolbar">
        <b aria-live="polite">{loading ? "Loading products…" : hasFilters ? `${rows.length} of ${products.length} products` : `${products.length} products`}</b>
        <div className="products-toolbar__controls">
          <input className="input search" type="search" aria-label="Search products" placeholder="Search title, slug or SKU…" value={query} onChange={event => setQuery(event.target.value)} />
          <div className="products-view-toggle" role="group" aria-label="Product view">
            <button type="button" aria-label="Table view" aria-pressed={view === "table"} onClick={() => changeView("table")}><Table2 size={17} aria-hidden="true" /><span>Table</span></button>
            <button type="button" aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => changeView("grid")}><LayoutGrid size={17} aria-hidden="true" /><span>Grid</span></button>
          </div>
        </div>
      </div>
      <div className="products-filters" role="group" aria-label="Filter products">
        <label htmlFor="products-experience"><span>Customer experience</span><select id="products-experience" className="input" value={experience} onChange={event => setExperience(event.target.value as typeof experience)}>
          <option value="all">All experiences</option>
          {Object.entries(modeLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label htmlFor="products-status"><span>Status</span><select id="products-status" className="input" value={status} onChange={event => setStatus(event.target.value as typeof status)}>
          <option value="all">All statuses</option><option value="published">Published</option><option value="draft">Draft</option>
        </select></label>
        {hasFilters ? <button type="button" className="btn products-filters__clear" onClick={clearFilters}>Clear filters</button> : null}
      </div>
      {loading ? <p className="products-empty" role="status">Loading your product library…</p> : view === "table" ?
        <div className="table-scroll"><table><caption className="sr-only">Products in table view</caption><thead><tr><th scope="col">Product</th><th scope="col">Source</th><th scope="col">Customer experience</th><th scope="col">SKUs</th><th scope="col">From</th><th scope="col">Status</th></tr></thead><tbody>{rows.map(product =>
          <tr key={product.id}><td><Link className="product-cell" href={`/admin/products/${product.id}`}><ProductCover key={`${product.id}:${product.updatedAt}`} id={product.id} title={product.title} updatedAt={product.updatedAt} /><span className="product-cell__text"><b>{product.title}</b><small>{product.slug}</small></span></Link></td><td>{sourceLabel[product.sourceKind]}</td><td>{modeLabel[product.customizationMode]}</td><td>{product.variants.length}</td><td>{startingPrice(product)}</td><td><Tag tone={product.status === "published" ? "green" : "neutral"}>{product.status}</Tag></td></tr>
        )}{rows.length === 0 ? <tr><td colSpan={6} className="empty-table">{error ? "Products could not be loaded. Please refresh to try again." : empty}</td></tr> : null}</tbody></table></div> :
        rows.length ? <ul className="admin-product-grid" aria-label="Products in grid view">{rows.map(product =>
          <li key={product.id}><Link className="admin-product-card" href={`/admin/products/${product.id}`}>
            <div className="admin-product-card__image"><ProductCover key={`${product.id}:${product.updatedAt}`} id={product.id} title={product.title} updatedAt={product.updatedAt} /><Tag tone={product.status === "published" ? "green" : "neutral"}>{product.status}</Tag></div>
            <div className="admin-product-card__body"><h2 title={product.title}>{product.title}</h2><p className="admin-product-card__slug" title={product.slug}>{product.slug}</p><p className="admin-product-card__source">{sourceLabel[product.sourceKind]}<span>·</span>{modeLabel[product.customizationMode]}</p><div className="admin-product-card__footer"><b>{startingPrice(product)}</b><span>{product.variants.length} {product.variants.length === 1 ? "SKU" : "SKUs"}</span></div></div>
          </Link></li>
        )}</ul> : <p className="products-empty">{error ? "Products could not be loaded. Please refresh to try again." : empty}</p>}
    </div>
  </section>;
}
