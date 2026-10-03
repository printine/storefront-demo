"use client";

import { useEffect, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";
import { Modal } from "./ui";

type RemoteModel = { id: string; name: string; publishedVersion?: number; categories?: { name: string }[]; capabilities?: string[] };
type Page = { items: RemoteModel[]; pagination?: { page: number; totalPages: number; total: number } };

export function ProductModelPicker({ open, product, onClose, onChanged }: { open: boolean; product: StoreProduct; onClose: () => void; onChanged: (product: StoreProduct) => void }) {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<Page | null>(null);
  const [selected, setSelected] = useState<RemoteModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    adminRequest<Page>(`/printine/catalog?kind=model&page=${page}&q=${encodeURIComponent(submittedQuery)}`)
      .then((result) => { if (!cancelled) setCatalog(result); })
      .catch((cause) => { if (!cancelled) setError(cause.message); });
    return () => { cancelled = true; };
  }, [open, page, submittedQuery]);
  async function replace() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const result = await adminRequest<{ product: StoreProduct }>(`/products/${product.id}/replace-model`, { method: "POST", body: JSON.stringify({ modelId: selected.id, confirmReset: true }) });
      onChanged(result.product); setSelected(null); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not change model."); }
    finally { setBusy(false); }
  }
  return <Modal open={open} className="catalog-modal"><div className="modalbox product-model-modal" role="dialog" aria-modal="true" aria-label="Change Printine model">
    <div className="catalog-head"><div><h2>{selected ? "Confirm model replacement" : "Printine Model Catalog"}</h2><p className="muted">{selected ? "The selected Model replaces all current source options and SKU mappings." : "Choose a published Model for this Full Custom product."}</p></div><button className="btn" type="button" onClick={() => { setSelected(null); onClose(); }} aria-label="Close model picker">×</button></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {selected ? <div className="product-model-confirm"><div className="selected-model"><div className="modelimg"><img src={`/api/admin/printine/images/model/${encodeURIComponent(selected.id)}`} alt="" onError={(event) => { event.currentTarget.hidden = true; }} /></div><div><b>{selected.name}</b><div className="muted">{selected.id} · version {selected.publishedVersion ?? "—"}</div></div></div><p>Changing from <b>{product.sourceId}</b> to <b>{selected.id}</b> will clear the old options, store SKUs, prices and compare-at prices. The product returns to draft. Categories and collections stay assigned.</p><div className="product-model-confirm__actions"><button className="btn" type="button" onClick={() => setSelected(null)}>Back to models</button><button className="btn primary" type="button" disabled={busy} onClick={replace}>{busy ? "Replacing…" : "Replace and clear variants"}</button></div></div> : <>
      <form className="product-model-search" onSubmit={(event) => { event.preventDefault(); setCatalog(null); setPage(1); setSubmittedQuery(query.trim()); }}><input className="input" aria-label="Search Printine models" placeholder="Search models…" value={query} onChange={(event) => setQuery(event.target.value)} /><button className="btn" type="submit">Search</button></form>
      {catalog ? <><div className="product-model-results">{catalog.pagination?.total ?? catalog.items.length} models available to this App</div><div className="modelgrid">{catalog.items.map((model) => <article className="modelcard" key={model.id}><div className="modelimg"><img src={`/api/admin/printine/images/model/${encodeURIComponent(model.id)}`} alt="" onError={(event) => { event.currentTarget.hidden = true; }} /></div><div className="modelmeta"><div><b>{model.name}</b><div className="muted">{model.categories?.map((item) => item.name).join(", ") || "Published model"}<br />{model.id} · v{model.publishedVersion ?? "—"}</div></div></div><button className="btn primary" type="button" onClick={() => setSelected(model)}>Select model</button></article>)}</div>{catalog.items.length === 0 ? <p className="muted">No models found.</p> : null}<div className="product-model-pagination"><button className="btn" type="button" disabled={page <= 1} onClick={() => { setCatalog(null); setPage(page - 1); }}>Previous</button><span>Page {page}{catalog.pagination?.totalPages ? ` of ${catalog.pagination.totalPages}` : ""}</span><button className="btn" type="button" disabled={Boolean(catalog.pagination?.totalPages && page >= catalog.pagination.totalPages) || catalog.items.length < 24} onClick={() => { setCatalog(null); setPage(page + 1); }}>Next</button></div></> : <p className="muted">Loading Model Catalog…</p>}
    </>}
  </div></Modal>;
}
