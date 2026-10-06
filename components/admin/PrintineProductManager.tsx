"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";

type RemoteItem = { id: string; name?: string; title?: string; publishedVersion?: number; revision?: number; mode?: string; categories?: { name: string }[]; designer?: { name: string } };
type Page = { items: RemoteItem[]; pagination?: { page: number; totalPages: number; total: number } };
type Connection = { connected: boolean; scopes?: string[]; apiBaseUrl?: string };
const PAGE_SIZE = 20;

export function PrintineProductManager() {
  const router = useRouter();
  const params = useSearchParams();
  const [connection, setConnection] = useState<Connection | null>(null);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [kind, setKind] = useState<"model" | "design_product">(params.get("kind") === "design_product" && !params.has("replace") ? "design_product" : "model");
  const replaceId = params.get("replace");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<Page | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([adminRequest<Connection>("/printine/connection"), adminRequest<{ products: StoreProduct[] }>("/products")]).then(([status, list]) => { setConnection(status); setProducts(list.products); }).catch((cause) => setError(cause.message));
  }, []);
  useEffect(() => {
    if (!connection?.connected) return;
    if (!connection.scopes?.includes(kind === "model" ? "models:read" : "designs:read")) return;
    let cancelled = false;
    adminRequest<Page>(`/printine/catalog?kind=${kind}&page=${page}&limit=${PAGE_SIZE}&q=${encodeURIComponent(submittedQuery)}`)
      .then((result) => { if (!cancelled) { setCatalog(result); setCatalogError(""); } })
      .catch((cause) => { if (!cancelled) setCatalogError(cause instanceof Error ? cause.message : "Could not load the remote catalog."); });
    return () => { cancelled = true; };
  }, [connection, kind, page, submittedQuery, catalogRetry]);
  function reloadCatalog() {
    setCatalog(null);
    setCatalogError("");
    setCatalogRetry((current) => current + 1);
  }
  async function select(item: RemoteItem) {
    if (replaceId && !window.confirm("Replacing the model permanently clears its previous options, SKU mappings and prices. Continue?")) return;
    setBusyId(item.id); setError("");
    try {
      const result = replaceId
        ? await adminRequest<{ product: StoreProduct }>(`/products/${replaceId}/replace-model`, { method: "POST", body: JSON.stringify({ modelId: item.id, confirmReset: true }) })
        : await adminRequest<{ product: StoreProduct }>("/products", { method: "POST", body: JSON.stringify({ sourceKind: kind, sourceId: item.id }) });
      router.push(`/admin/products/${result.product.id}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not import source."); setBusyId(null); }
  }
  const replacing = replaceId ? products.find((product) => product.id === replaceId) : null;
  return <section className="printine-manager"><div className="head"><div><div className="eyebrow">CATALOG <span>·</span> PRINTINE SOURCES</div><h1>{replaceId ? "Replace model" : "Choose a Printine source"}</h1><p className="muted">{replaceId ? `Choose a new model for ${replacing?.title ?? "this product"}. Its previous options, SKU mappings and prices will be cleared.` : "Import a published model or approved design work as a draft, then set prices and publish."}</p></div><Link className="btn" href={replaceId ? `/admin/products/${replaceId}` : "/admin/products/new"}>← Back</Link></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {!connection?.connected ? <div className="box"><h3>Connect Printine first</h3><p className="muted">Add a Developer Center App API key in Settings.</p><Link className="btn primary" href="/admin/settings">Open settings ↗</Link></div> : <div className="box printine-manager__catalog"><div className="printine-manager__controls"><div className="printine-manager__tabs" role="group" aria-label="Printine source"><button type="button" className={kind === "model" ? "is-active" : ""} aria-pressed={kind === "model"} onClick={() => { setCatalog(null); setKind("model"); setPage(1); }}>Model Catalog</button>{!replaceId ? <button type="button" className={kind === "design_product" ? "is-active" : ""} aria-pressed={kind === "design_product"} onClick={() => { setCatalog(null); setKind("design_product"); setPage(1); }}>Designer products</button> : null}</div><form className="printine-manager__search" onSubmit={(event) => { event.preventDefault(); setCatalog(null); setPage(1); setSubmittedQuery(query.trim()); }}><label className="sr-only" htmlFor="printine-catalog-search">Search remote products</label><input id="printine-catalog-search" className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={kind === "model" ? "Search models…" : "Search design works…"} /><button className="btn" type="submit">Search</button></form></div>
    {catalog ? <><div className="printine-manager__results"><div><b>{kind === "model" ? "Published models" : "Approved design works"}</b><span>{catalog.pagination?.total ?? catalog.items.length} available to this App</span></div></div>{catalog.items.length ? <div className="printine-manager__grid">{catalog.items.map((item) => {
      const imported = products.find((product) => product.sourceKind === kind && product.sourceId === item.id);
      const details = kind === "model" ? item.categories?.map((entry) => entry.name).join(", ") || "Published model" : [item.designer?.name || "Designer", item.mode?.replaceAll("_", " ")].filter(Boolean).join(" · ");
      return <article className="printine-source-card" key={item.id}><div className="printine-source-card__preview"><span aria-hidden="true">{kind === "model" ? "MODEL" : "DESIGN"}</span><img src={`/api/admin/printine/images/${kind}/${encodeURIComponent(item.id)}`} alt="" onError={(event) => { event.currentTarget.hidden = true; }} /></div><div className="printine-source-card__body"><div className="printine-source-card__kicker">{kind === "model" ? `Model · v${item.publishedVersion ?? "—"}` : `Design · rev ${item.revision ?? "—"}`}{imported ? <span className="printine-source-card__imported">Imported</span> : null}</div><h3 title={item.name || item.title || item.id}>{item.name || item.title || item.id}</h3><p>{details}</p><small title={item.id}>{item.id}</small></div><div className="printine-source-card__footer">{imported && !replaceId ? <Link className="btn" href={`/admin/products/${imported.id}`}>Open product →</Link> : <button className="btn primary" type="button" disabled={busyId !== null || Boolean(replaceId && imported && imported.id !== replaceId)} onClick={() => select(item)}>{busyId === item.id ? "Working…" : replaceId ? "Use this model" : "Import draft →"}</button>}</div></article>;
    })}</div> : <div className="printine-manager__empty">No sources found. Try another search.</div>}<div className="printine-manager__pagination"><span>Page {catalog.pagination?.page || page}{catalog.pagination?.totalPages ? ` of ${catalog.pagination.totalPages}` : ""} · {PAGE_SIZE} per page</span><div><button className="btn" type="button" disabled={page <= 1} onClick={() => { setCatalog(null); setPage(page - 1); }}>Previous</button><button className="btn" type="button" disabled={catalog.pagination?.totalPages ? page >= catalog.pagination.totalPages : catalog.items.length < PAGE_SIZE} onClick={() => { setCatalog(null); setPage(page + 1); }}>Next</button></div></div></> : <div className="printine-manager__empty">{catalogError ? <div role="alert"><strong>Could not load the {kind === "model" ? "model catalog" : "designer products"}.</strong><p>{catalogError}</p>{kind === "model" && catalogError.includes("model catalog service is temporarily unavailable") && <p>Check that this Gateway has a reachable Model Catalog service.</p>}{connection.apiBaseUrl && <p>Gateway: {connection.apiBaseUrl}</p>}<button className="btn" type="button" onClick={reloadCatalog}>Retry</button></div> : connection.scopes?.includes(kind === "model" ? "models:read" : "designs:read") ? "Loading remote catalog…" : `This key needs ${kind === "model" ? "models:read" : "designs:read"}.`}</div>}</div>}
  </section>;
}
