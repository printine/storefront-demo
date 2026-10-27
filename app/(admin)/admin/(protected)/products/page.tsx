"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, LoaderCircle, RefreshCw, Table2, X } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";
import { Tag } from "@/components/admin/ui";
import { ProductCover } from "@/components/admin/ProductCover";
import { useAdminCanWrite } from "@/components/admin/AdminAccess";
import { MAX_BULK_PRODUCTS, type ProductBulkStatus, type ProductBulkStatusResult } from "@/lib/admin/product-bulk-status";

import { MAX_MODEL_UPDATE_BATCH, type ModelUpdateMap, type ModelUpgradeOutcome } from "@/lib/admin/model-updates";
import { ModelUpdateBadge } from "@/components/admin/ProductModelVersion";
import { ModelUpgradeDialog } from "@/components/admin/ModelUpgradeDialog";

const sourceLabel = { model: "Printine model", design_product: "Design work", manual: "Manual" };
const modeLabel = { full_custom: "Full Custom", easy_customize: "Easy Customize", ready_to_buy: "Ready to buy", standard: "Standard" };
const viewKey = "printine-admin-products-view";
type View = "table" | "grid";
const startingPrice = (product: StoreProduct) => {
  const prices = product.variants.map(variant => variant.priceCents).filter((price): price is number => price !== null);
  return prices.length ? `$${(Math.min(...prices) / 100).toFixed(2)}` : "Set price";
};

export default function ProductsPage() {
  const canWrite = useAdminCanWrite();
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [updates, setUpdates] = useState<ModelUpdateMap>({});
  const [updateFilter, setUpdateFilter] = useState("all");
  const [updateBusy, setUpdateBusy] = useState(false);
  const [reviewIds, setReviewIds] = useState<string[] | null>(null);
  const [upgradeResults, setUpgradeResults] = useState<ModelUpgradeOutcome[]>([]);
  const [updateMessage, setUpdateMessage] = useState("");
  const updatePending = useRef(false), autoChecked = useRef(false);
  const [query, setQuery] = useState("");
  const [experience, setExperience] = useState<StoreProduct["customizationMode"] | "all">("all");
  const [status, setStatus] = useState<StoreProduct["status"] | "all">("all");
  const [view, setView] = useState<View>("table");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pendingStatus, setPendingStatus] = useState<ProductBulkStatus | null>(null);
  const [bulkResult, setBulkResult] = useState<ProductBulkStatusResult | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const pendingRef = useRef(false);
  useEffect(() => {
    let active = true;
    adminRequest<{ products: StoreProduct[]; modelUpdates: ModelUpdateMap }>("/products").then(result => {
      if (!active) return;
      try { if (localStorage.getItem(viewKey) === "grid") setView("grid"); } catch { /* Storage may be disabled. */ }
      const requested = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("updates");
      if (requested && ["available", "error", "unknown"].includes(requested)) setUpdateFilter(requested);
      setProducts(result.products); setUpdates(result.modelUpdates ?? {});
    }).catch(cause => { if (active) setError(cause.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const rows = useMemo(() => products.filter(product =>
    (experience === "all" || product.customizationMode === experience) &&
    (status === "all" || product.status === status) &&
    (updateFilter === "all" || updates[product.id]?.state === updateFilter) &&
    `${product.title} ${product.slug} ${product.variants.map(item => item.sku).join(" ")}`.toLowerCase().includes(query.toLowerCase())
  ), [products, query, experience, status, updateFilter, updates]);
  const selected = new Set(selectedIds);
  const selectableIds = rows.slice(0, MAX_BULK_PRODUCTS).map(product => product.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every(id => selected.has(id));
  const busy = pendingStatus !== null || reviewIds !== null;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedIds.length > 0 && !allSelected;
  }, [selectedIds.length, allSelected]);
  const clearSelection = () => { setSelectedIds([]); setBulkResult(null); };
  function toggleProduct(id: string, checked: boolean) {
    setSelectedIds(current => checked ? current.includes(id) || current.length >= MAX_BULK_PRODUCTS ? current : [...current, id] : current.filter(value => value !== id));
  }
  async function changeProductStatus(nextStatus: ProductBulkStatus) {
    if (pendingRef.current || !canWrite || !selectedIds.length) return;
    pendingRef.current = true;
    setPendingStatus(nextStatus); setBulkResult(null); setError("");
    try {
      const result = await adminRequest<ProductBulkStatusResult>("/products/bulk", { method: "POST", body: JSON.stringify({ productIds: selectedIds, status: nextStatus }) });
      const byId = new Map(result.items.filter(item => item.outcome !== "failed").map(item => [item.id, item]));
      setProducts(current => current.map(product => {
        const item = byId.get(product.id);
        return item?.status && item.updatedAt !== null ? { ...product, title: item.title, status: item.status, updatedAt: item.updatedAt } : product;
      }));
      setSelectedIds(result.items.filter(item => item.outcome === "failed").map(item => item.id));
      setBulkResult(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not confirm the updates. Refresh the list or retry; already updated products will be skipped."); }
    finally { pendingRef.current = false; setPendingStatus(null); }
  }
  const checkUpdates = useCallback(async (ids: string[], force: boolean) => {
    if (updatePending.current || !ids.length || !canWrite) return;
    updatePending.current = true; setUpdateBusy(true); setUpdateMessage(""); setError("");
    try {
      let deferred = 0;
      for (let offset = 0; offset < ids.length; offset += MAX_MODEL_UPDATE_BATCH) {
        const data = await adminRequest<{ updates: ModelUpdateMap }>("/products/model-updates", { method: "POST", body: JSON.stringify({ action: "check", productIds: ids.slice(offset, offset + MAX_MODEL_UPDATE_BATCH), force }) });
        deferred += Object.values(data.updates).filter(item => item.needsCheck).length;
        setUpdates(current => ({ ...current, ...data.updates }));
      }
      if (force) setUpdateMessage(deferred ? "Some templates remain unchecked. Run another check to continue." : "Update check finished. Review available updates before upgrading.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not check updates. Your templates are unchanged."); }
    finally { updatePending.current = false; setUpdateBusy(false); }
  }, [canWrite]);
  useEffect(() => {
    if (!canWrite || loading || autoChecked.current) return;
    autoChecked.current = true;
    void checkUpdates(products.filter(product => updates[product.id]?.needsCheck).map(product => product.id), false);
  }, [canWrite, loading, products, updates, checkUpdates]);
  const modelProducts = products.filter(product => product.sourceKind === "model");
  const availableUpdates = modelProducts.filter(product => updates[product.id]?.state === "available");
  const checkIds = (selectedIds.length ? modelProducts.filter(product => selectedIds.includes(product.id)) : modelProducts).map(product => product.id);
  const reviewableIds = (selectedIds.length ? modelProducts.filter(product => selectedIds.includes(product.id)) : availableUpdates).map(product => product.id).slice(0, MAX_MODEL_UPDATE_BATCH);
  const lastChecked = Math.max(0, ...Object.values(updates).map(item => item.checkedAt ?? 0));
  async function upgraded(items: ModelUpgradeOutcome[]) {
    setUpgradeResults(items);
    setSelectedIds(items.filter(item => item.outcome === "failed").map(item => item.productId));
    const fresh = await adminRequest<{ products: StoreProduct[]; modelUpdates: ModelUpdateMap }>("/products");
    setProducts(fresh.products); setUpdates(fresh.modelUpdates ?? {});
  }
  const hasFilters = Boolean(query || experience !== "all" || status !== "all" || updateFilter !== "all");
  const clearFilters = () => { setQuery(""); setExperience("all"); setStatus("all"); setUpdateFilter("all"); clearSelection(); };
  const changeView = (next: View) => {
    setView(next);
    try { localStorage.setItem(viewKey, next); } catch { /* Switching still works without persistence. */ }
  };
  const empty = products.length ? "No matching products. Adjust your search or filters." : "No products yet. Choose a source to add one.";

  return <section className="products-page">
    <div className="head"><div><div className="eyebrow">CATALOG <span>·</span> STORE PRODUCTS</div><h1>Products</h1><p className="muted">One product library for Printine models, design works, and regular products.</p></div>{canWrite ? <Link className="btn primary" href="/admin/products/new">+ Add product</Link> : null}</div>
    {modelProducts.length ? <section className="model-update-notice model-update-notice--compact" data-state={availableUpdates.length ? "available" : "unknown"} aria-label="Product template updates" aria-describedby="products-template-update-help">
      <div className="model-update-summary" title={lastChecked ? `Last checked ${new Date(lastChecked).toLocaleString()}` : "No template checks yet"}><RefreshCw size={15} aria-hidden="true" /><strong aria-live="polite">{availableUpdates.length ? `${availableUpdates.length} product update${availableUpdates.length === 1 ? "" : "s"} available` : "Product templates"}</strong><span className="model-update-optional">Optional</span></div>
      <span id="products-template-update-help" className="sr-only">{updateBusy ? "Checking published Model versions." : "Template upgrades are optional. Review updates before changing templates. Existing designs, orders and store prices are kept."} {lastChecked ? `Last checked ${new Date(lastChecked).toLocaleString()}` : "No template checks yet"}</span>
      {canWrite ? <div className="model-update-notice__actions"><button type="button" className="btn" disabled={busy || updateBusy || !checkIds.length} onClick={() => void checkUpdates(checkIds, true)}>{updateBusy ? "Checking…" : selectedIds.length ? "Check selected" : "Check all updates"}</button><button type="button" className="btn model-update-review" disabled={busy || updateBusy || !reviewableIds.length} onClick={() => setReviewIds(reviewableIds)}>Review upgrades ({reviewableIds.length})</button></div> : null}
    </section> : null}
    {updateMessage ? <p className="muted" role="status">{updateMessage}</p> : null}
    {upgradeResults.length ? <div className="products-bulk-result" role={upgradeResults.some(item => item.outcome === "failed") ? "alert" : "status"}><strong>{upgradeResults.filter(item => item.outcome === "updated").length} upgraded · {upgradeResults.filter(item => item.outcome === "unchanged").length} already updated · {upgradeResults.filter(item => item.outcome === "failed").length} failed</strong>{upgradeResults.filter(item => item.error).map(item => <p key={item.productId}>{item.title}: {item.error}</p>)}</div> : null}
    {error ? <p className="err" role="alert">{error}</p> : null}
    {bulkResult ? <div className={`products-bulk-result ${bulkResult.failed ? "has-failures" : ""}`} role={bulkResult.failed ? "alert" : "status"}>
      <strong>{bulkResult.updated} {bulkResult.status === "published" ? "published" : "unpublished"} · {bulkResult.unchanged} already {bulkResult.status === "published" ? "published" : "unpublished"} · {bulkResult.failed} failed</strong>
      {bulkResult.failed ? <details open><summary>Review failed products</summary><ul>{bulkResult.items.filter(item => item.outcome === "failed").map(item => <li key={item.id}><b>{item.title}</b><span>{item.error}</span></li>)}</ul><p>Failed products remain selected so you can retry after fixing them.</p></details> : null}
    </div> : null}
    <div className="panel">
      <div className="toolbar products-toolbar">
        <b aria-live="polite">{loading ? "Loading products…" : hasFilters ? `${rows.length} of ${products.length} products` : `${products.length} products`}</b>
        <div className="products-toolbar__controls">
          <input className="input search" type="search" aria-label="Search products" placeholder="Search title, slug or SKU…" value={query} disabled={busy} onChange={event => { setQuery(event.target.value); clearSelection(); }} />
          <div className="products-view-toggle" role="group" aria-label="Product view">
            <button type="button" aria-label="Table view" aria-pressed={view === "table"} onClick={() => changeView("table")}><Table2 size={17} aria-hidden="true" /><span>Table</span></button>
            <button type="button" aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => changeView("grid")}><LayoutGrid size={17} aria-hidden="true" /><span>Grid</span></button>
          </div>
        </div>
      </div>
      <div className="products-filters" role="group" aria-label="Filter products">
        <label htmlFor="products-experience"><span>Customer experience</span><select id="products-experience" className="input" value={experience} disabled={busy} onChange={event => { setExperience(event.target.value as typeof experience); clearSelection(); }}>
          <option value="all">All experiences</option>
          {Object.entries(modeLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label htmlFor="products-status"><span>Status</span><select id="products-status" className="input" value={status} disabled={busy} onChange={event => { setStatus(event.target.value as typeof status); clearSelection(); }}>
          <option value="all">All statuses</option><option value="published">Published</option><option value="draft">Draft</option>
        </select></label>
        <label htmlFor="products-updates"><span>Template updates</span><select id="products-updates" className="input" value={updateFilter} disabled={busy} onChange={event => { setUpdateFilter(event.target.value); clearSelection(); }}><option value="all">All templates</option><option value="available">Updates available</option><option value="error">Check failed</option><option value="unknown">Not checked</option></select></label>
        {hasFilters ? <button type="button" className="btn products-filters__clear" disabled={busy} onClick={clearFilters}>Clear filters</button> : null}
      </div>
      {canWrite && !loading && products.length > 0 ? <div className="products-bulkbar" aria-label="Bulk product actions" aria-busy={busy}>
        <label className="products-select-all"><input ref={selectAllRef} type="checkbox" aria-label={rows.length > MAX_BULK_PRODUCTS ? `Select first ${MAX_BULK_PRODUCTS} matching products` : "Select all matching products"} checked={allSelected} disabled={busy || !selectableIds.length} onChange={event => setSelectedIds(event.target.checked ? selectableIds : [])} /><span>{selectedIds.length ? `${selectedIds.length} selected` : rows.length > MAX_BULK_PRODUCTS ? `Select first ${MAX_BULK_PRODUCTS}` : "Select all"}</span></label>
        <div className="products-bulkbar__actions"><button type="button" className="btn primary" disabled={busy || !selectedIds.length} onClick={() => void changeProductStatus("published")}>{pendingStatus === "published" ? <LoaderCircle size={14} className="editor-colors-spinner" aria-hidden="true" /> : null}{pendingStatus === "published" ? "Publishing…" : "Publish selected"}</button><button type="button" className="btn" disabled={busy || !selectedIds.length} onClick={() => void changeProductStatus("draft")}>{pendingStatus === "draft" ? <LoaderCircle size={14} className="editor-colors-spinner" aria-hidden="true" /> : null}{pendingStatus === "draft" ? "Unpublishing…" : "Unpublish selected"}</button>{selectedIds.length ? <button type="button" className="products-clear-selection" disabled={busy} aria-label="Clear selection" onClick={clearSelection}><X size={16} /></button> : null}</div>
        {rows.length > MAX_BULK_PRODUCTS ? <small>Up to {MAX_BULK_PRODUCTS} products per batch.</small> : null}
      </div> : null}
      {loading ? <p className="products-empty" role="status">Loading your product library…</p> : view === "table" ?
        <div className="table-scroll"><table><caption className="sr-only">Products in table view</caption><thead><tr>{canWrite ? <th scope="col" className="products-select-cell"><span className="sr-only">Select product</span></th> : null}<th scope="col">Product</th><th scope="col">Source</th><th scope="col">Customer experience</th><th scope="col">SKUs</th><th scope="col">From</th><th scope="col">Status</th></tr></thead><tbody>{rows.map(product =>
          <tr key={product.id} className={selected.has(product.id) ? "is-selected" : undefined}>{canWrite ? <td className="products-select-cell"><input type="checkbox" aria-label={`Select ${product.title}`} checked={selected.has(product.id)} disabled={busy || selectedIds.length >= MAX_BULK_PRODUCTS && !selected.has(product.id)} onChange={event => toggleProduct(product.id, event.target.checked)} /></td> : null}<td><Link className="product-cell" href={`/admin/products/${product.id}`}><ProductCover key={`${product.id}:${product.updatedAt}`} id={product.id} title={product.title} updatedAt={product.updatedAt} /><span className="product-cell__text"><b>{product.title}</b><small>{product.slug}</small></span></Link></td><td className="model-source-cell">{sourceLabel[product.sourceKind]}<ModelUpdateBadge update={updates[product.id]} /></td><td>{modeLabel[product.customizationMode]}</td><td>{product.variants.length}</td><td>{startingPrice(product)}</td><td><Tag tone={product.status === "published" ? "green" : "neutral"}>{product.status}</Tag></td></tr>
        )}{rows.length === 0 ? <tr><td colSpan={canWrite ? 7 : 6} className="empty-table">{error ? "Products could not be loaded. Please refresh to try again." : empty}</td></tr> : null}</tbody></table></div> :
        rows.length ? <ul className="admin-product-grid" aria-label="Products in grid view">{rows.map(product =>
          <li key={product.id} className={selected.has(product.id) ? "is-selected" : undefined}>{canWrite ? <input className="products-card-select" type="checkbox" aria-label={`Select ${product.title}`} checked={selected.has(product.id)} disabled={busy || selectedIds.length >= MAX_BULK_PRODUCTS && !selected.has(product.id)} onChange={event => toggleProduct(product.id, event.target.checked)} /> : null}<Link className="admin-product-card" href={`/admin/products/${product.id}`}>
            <div className="admin-product-card__image"><ProductCover key={`${product.id}:${product.updatedAt}`} id={product.id} title={product.title} updatedAt={product.updatedAt} /><Tag tone={product.status === "published" ? "green" : "neutral"}>{product.status}</Tag></div>
            <div className="admin-product-card__body"><h2 title={product.title}>{product.title}</h2><p className="admin-product-card__slug" title={product.slug}>{product.slug}</p><p className="admin-product-card__source">{sourceLabel[product.sourceKind]}<span>·</span>{modeLabel[product.customizationMode]}</p><ModelUpdateBadge update={updates[product.id]} /><div className="admin-product-card__footer"><b>{startingPrice(product)}</b><span>{product.variants.length} {product.variants.length === 1 ? "SKU" : "SKUs"}</span></div></div>
          </Link></li>
        )}</ul> : <p className="products-empty">{error ? "Products could not be loaded. Please refresh to try again." : empty}</p>}
    </div>
    {reviewIds ? <ModelUpgradeDialog productIds={reviewIds} onClose={() => setReviewIds(null)} onComplete={upgraded} /> : null}
  </section>;
}
