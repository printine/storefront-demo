"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type ChangeEvent } from "react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import type { Collection } from "@/lib/server/catalog";
import { Tag } from "@/components/admin/ui";

type ProductResult = { id: string; title: string; category: string; fromPrice: number | null; imageUrl: string | null; status: string };
const PAGE_SIZE = 20;
const slugify = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export default function CollectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [collection, setCollection] = useState<Collection | null>(null);
  const [form, setForm] = useState<Collection | null>(null);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const [products, setProducts] = useState<ProductResult[]>([]);
  const [total, setTotal] = useState(0);
  const [productsLoading, setProductsLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerSelectedOnly, setPickerSelectedOnly] = useState(false);
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerItems, setPickerItems] = useState<ProductResult[]>([]);
  const [pickerTotal, setPickerTotal] = useState(0);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const canEdit = actor?.role === "owner" || actor?.role === "admin";
  const selectedIds = form?.productIds;

  useEffect(() => {
    let live = true;
    Promise.all([adminRequest<{ collection: Collection }>(`/collections/${id}`), adminRequest<{ user: SessionUser }>("/me")])
      .then(([result, me]) => { if (live) { setCollection(result.collection); setForm(result.collection); setActor(me.user); } })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load collection."); });
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    if (!selectedIds) return;
    let live = true;
    const timer = setTimeout(() => {
      setProductsLoading(true);
      adminRequest<{ items: ProductResult[]; total: number }>("/catalog-products/search", { method: "POST", body: JSON.stringify({ selectedIds, selectedOnly: true, page, pageSize: PAGE_SIZE }) })
        .then((result) => { if (live) { setProducts(result.items); setTotal(result.total); if (page > 1 && (page - 1) * PAGE_SIZE >= result.total) setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE))); } })
        .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load collection products."); })
        .finally(() => { if (live) setProductsLoading(false); });
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [selectedIds, page]);

  useEffect(() => {
    if (!pickerOpen || !selectedIds) return;
    let live = true;
    const timer = setTimeout(() => {
      setPickerLoading(true); setPickerError("");
      adminRequest<{ items: ProductResult[]; total: number }>("/catalog-products/search", { method: "POST", body: JSON.stringify({ q: pickerQuery, selectedIds, selectedOnly: pickerSelectedOnly, page: pickerPage, pageSize: 12 }) })
        .then((result) => { if (live) { setPickerItems(result.items); setPickerTotal(result.total); if (pickerPage > 1 && (pickerPage - 1) * 12 >= result.total) setPickerPage(Math.max(1, Math.ceil(result.total / 12))); } })
        .catch((cause) => { if (live) setPickerError(cause instanceof Error ? cause.message : "Could not search products."); })
        .finally(() => { if (live) setPickerLoading(false); });
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [pickerOpen, pickerQuery, pickerSelectedOnly, pickerPage, selectedIds]);

  function update(patch: Partial<Collection>) { setForm((current) => current && { ...current, ...patch }); setMessage(""); }
  function changeName(name: string) { if (form) update({ name, slug: form.slug === slugify(form.name) ? slugify(name) : form.slug }); }
  function toggleProduct(productId: string) {
    if (!form) return;
    update({ productIds: form.productIds.includes(productId) ? form.productIds.filter((value) => value !== productId) : [...form.productIds, productId] });
  }

  async function uploadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 3 * 1024 * 1024) { setError("Choose a JPEG, PNG, or WebP image no larger than 3 MB."); return; }
    setUploading(true); setError("");
    try {
      const body = new FormData(); body.append("image", file);
      const response = await fetch("/api/admin/catalog-images", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body });
      const result = await response.json() as { imageId?: string; imageUrl?: string; error?: string };
      if (!response.ok || !result.imageId || !result.imageUrl) throw new Error(result.error || "Image upload failed.");
      update({ imageId: result.imageId, imageUrl: result.imageUrl });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Image upload failed."); }
    finally { setUploading(false); }
  }

  async function save() {
    if (!form || !canEdit) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<{ collection: Collection }>(`/collections/${id}`, { method: "PATCH", body: JSON.stringify({ name: form.name, slug: form.slug, description: form.description, imageId: form.imageId, status: form.status, productIds: form.productIds }) });
      setCollection(result.collection); setForm(result.collection); setMessage("Collection saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save collection."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!collection || confirmName !== collection.name) return;
    setBusy(true); setError("");
    try { await adminRequest(`/collections/${id}`, { method: "DELETE", body: JSON.stringify({ confirmName }) }); router.push("/admin/collections"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete collection."); setBusy(false); }
  }

  return <section className="collection-detail-page">
    <div className="head collection-detail-head"><div><Link className="btn" href="/admin/collections">← Collections</Link><div className="eyebrow">CATALOG <span>·</span> COLLECTION</div><h1>{form?.name || "Collection"}</h1><p className="muted">Curate products for this collection.</p></div>{canEdit && form ? <button className="btn primary" type="button" disabled={busy || uploading} onClick={save}>{busy ? "Saving…" : "Save changes"}</button> : null}</div>
    {error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}
    {message ? <p className="taxonomy-success" role="status">{message}</p> : null}
    {!form ? <p className="muted">{error ? "" : "Loading collection…"}</p> : <div className="collection-detail-grid"><div className="collection-detail-main">
      <div className="box collection-identity"><div className="collection-cover">{form.imageUrl ? <Image src={form.imageUrl} alt="Collection cover" width={190} height={190} unoptimized /> : <div className="collection-cover-empty">Add a collection image</div>}{canEdit ? <div className="collection-cover-actions"><label className="btn">{uploading ? "Uploading…" : form.imageId ? "Replace image" : "Upload image"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={uploadImage} /></label>{form.imageId ? <button className="btn" type="button" onClick={() => update({ imageId: null, imageUrl: null })}>Remove</button> : null}</div> : null}</div><div className="collection-identity-fields"><div className="field"><label htmlFor="collection-name">Name</label><input id="collection-name" className="input" maxLength={120} value={form.name} onChange={(event) => changeName(event.target.value)} disabled={!canEdit} /></div><div className="field"><label htmlFor="collection-description">Description</label><textarea id="collection-description" maxLength={500} rows={5} placeholder="Describe this collection for shoppers" value={form.description} onChange={(event) => update({ description: event.target.value })} disabled={!canEdit} /></div></div></div>
      <div className="box collection-products"><div className="collection-products-heading"><div><h3>Collection items <span>{form.productIds.length}</span></h3><p className="muted">Choose the products that appear in this collection.</p></div>{canEdit ? <button className="btn" type="button" onClick={() => { setPickerOpen(true); setPickerPage(1); }}>Manage products</button> : null}</div>
        {productsLoading ? <p className="muted">Loading products…</p> : products.length ? <div className="collection-product-grid">{products.map((product) => <article className="collection-product-card" key={product.id}><div className="collection-product-image"><span aria-hidden="true">{product.title.slice(0, 1).toUpperCase()}</span>{product.imageUrl ? <Image src={product.imageUrl} alt="" width={240} height={220} unoptimized onError={(event) => { event.currentTarget.hidden = true; }} /> : null}</div><div className="collection-product-info"><strong>{product.title}</strong><span>{product.status === "demo" ? "Demo product" : product.status}</span></div>{canEdit ? <button type="button" className="collection-product-remove" aria-label={`Remove ${product.title} from collection`} onClick={() => toggleProduct(product.id)}>×</button> : null}</article>)}</div> : <div className="collection-products-empty"><strong>No products yet</strong><p className="muted">Add products to build this collection.</p>{canEdit ? <button className="btn" type="button" onClick={() => setPickerOpen(true)}>Choose products</button> : null}</div>}
        {total > PAGE_SIZE ? <div className="collection-products-pagination"><span>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}</span><div><button className="btn" type="button" disabled={page === 1 || productsLoading} onClick={() => setPage(page - 1)}>Previous</button><button className="btn" type="button" disabled={page * PAGE_SIZE >= total || productsLoading} onClick={() => setPage(page + 1)}>Next</button></div></div> : null}
      </div>
    </div><aside className="collection-detail-side"><div className="box"><h3>Publishing</h3><p className="muted">Control whether this collection appears in storefront browsing.</p><select aria-label="Collection visibility" value={form.status} onChange={(event) => update({ status: event.target.value as Collection["status"] })} disabled={!canEdit}><option value="active">Active</option><option value="hidden">Hidden</option></select><div className="collection-status-summary"><Tag tone={form.status === "active" ? "green" : "neutral"}>{form.status}</Tag><span>{form.productIds.length} products selected</span></div></div><div className="box"><h3>Search listing</h3><div className="field"><label htmlFor="collection-slug">URL slug</label><input id="collection-slug" className="input" value={form.slug} maxLength={80} onChange={(event) => update({ slug: slugify(event.target.value) })} disabled={!canEdit} /></div><p className="muted">Changing the slug changes links to this collection.</p></div>{canEdit ? <div className="box collection-danger"><h3>Delete collection</h3>{deleting ? <><p>Type <strong>{collection?.name}</strong> to confirm deletion.</p><input className="input" aria-label="Confirm collection name" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" /><div><button className="btn" type="button" onClick={() => { setDeleting(false); setConfirmName(""); }}>Cancel</button><button className="btn taxonomy-danger" type="button" disabled={busy || confirmName !== collection?.name} onClick={remove}>Delete permanently</button></div></> : <button className="btn" type="button" onClick={() => setDeleting(true)}>Delete collection…</button>}</div> : null}</aside></div>}
    {pickerOpen && form ? <div className="modal show" role="dialog" aria-modal="true" aria-label="Choose collection products"><div className="modalbox collection-picker-modal"><div className="collection-picker-head"><div><h2>Choose products</h2><p className="muted">{form.productIds.length} selected · changes save with the collection</p></div><button className="btn" type="button" onClick={() => setPickerOpen(false)}>Done</button></div><div className="collection-picker-toolbar"><input className="input" type="search" aria-label="Search products" placeholder="Search by name, ID, or category" value={pickerQuery} onChange={(event) => { setPickerQuery(event.target.value); setPickerPage(1); }} /><label><input type="checkbox" checked={pickerSelectedOnly} onChange={(event) => { setPickerSelectedOnly(event.target.checked); setPickerPage(1); }} /> Selected only</label></div><div className="collection-picker-list">{pickerLoading ? <p className="muted">Searching products…</p> : pickerItems.length ? pickerItems.map((product) => <label className="collection-picker-row" key={product.id}><input type="checkbox" checked={form.productIds.includes(product.id)} onChange={() => toggleProduct(product.id)} /><span className="collection-picker-thumb">{product.title.slice(0, 1).toUpperCase()}{product.imageUrl ? <Image src={product.imageUrl} alt="" width={52} height={52} unoptimized onError={(event) => { event.currentTarget.hidden = true; }} /> : null}</span><span className="collection-picker-name"><strong>{product.title}</strong><small>{product.category} · {product.status}</small></span></label>) : <p className="muted">No products match this search.</p>}</div>{pickerError ? <p className="taxonomy-alert" role="alert">{pickerError}</p> : null}<div className="collection-products-pagination"><span>{pickerTotal ? `${(pickerPage - 1) * 12 + 1}–${Math.min(pickerPage * 12, pickerTotal)} of ${pickerTotal}` : "0 products"}</span><div><button className="btn" type="button" disabled={pickerPage === 1 || pickerLoading} onClick={() => setPickerPage(pickerPage - 1)}>Previous</button><button className="btn" type="button" disabled={pickerPage * 12 >= pickerTotal || pickerLoading} onClick={() => setPickerPage(pickerPage + 1)}>Next</button></div></div></div></div> : null}
  </section>;
}
