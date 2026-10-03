"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type ChangeEvent } from "react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";
import type { Category } from "@/lib/server/catalog";

type ProductResult = { id: string; title: string; category: string; imageUrl: string | null; status: string };
const PAGE_SIZE = 20;
const PICKER_SIZE = 12;
const slugify = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function branchIds(categories: Category[], rootId: string) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const category of categories) {
      if (category.parentId && ids.has(category.parentId) && !ids.has(category.id)) {
        ids.add(category.id);
        changed = true;
      }
    }
  }
  return ids;
}

export default function CategoryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [category, setCategory] = useState<Category | null>(null);
  const [form, setForm] = useState<Category | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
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
  const children = categories.filter((item) => item.parentId === id);
  const blockedParents = branchIds(categories, id);

  useEffect(() => {
    let live = true;
    Promise.all([
      adminRequest<{ category: Category }>(`/categories/${id}`),
      adminRequest<{ categories: Category[] }>("/categories"),
      adminRequest<{ user: SessionUser }>("/me"),
    ]).then(([result, list, me]) => {
      if (live) { setCategory(result.category); setForm(result.category); setCategories(list.categories); setActor(me.user); }
    }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load category."); });
    return () => { live = false; };
  }, [id]);

  useEffect(() => {
    if (!selectedIds) return;
    let live = true;
    const timer = setTimeout(() => {
      setProductsLoading(true);
      adminRequest<{ items: ProductResult[]; total: number }>("/catalog-products/search", {
        method: "POST", body: JSON.stringify({ selectedIds, selectedOnly: true, page, pageSize: PAGE_SIZE }),
      }).then((result) => {
        if (live) { setProducts(result.items); setTotal(result.total); if (page > 1 && (page - 1) * PAGE_SIZE >= result.total) setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE))); }
      }).catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Could not load category products."); })
        .finally(() => { if (live) setProductsLoading(false); });
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [selectedIds, page]);

  useEffect(() => {
    if (!pickerOpen || !selectedIds) return;
    let live = true;
    const timer = setTimeout(() => {
      setPickerLoading(true); setPickerError("");
      adminRequest<{ items: ProductResult[]; total: number }>("/catalog-products/search", {
        method: "POST", body: JSON.stringify({ q: pickerQuery, selectedIds, selectedOnly: pickerSelectedOnly, page: pickerPage, pageSize: PICKER_SIZE }),
      }).then((result) => {
        if (live) { setPickerItems(result.items); setPickerTotal(result.total); if (pickerPage > 1 && (pickerPage - 1) * PICKER_SIZE >= result.total) setPickerPage(Math.max(1, Math.ceil(result.total / PICKER_SIZE))); }
      }).catch((cause) => { if (live) setPickerError(cause instanceof Error ? cause.message : "Could not search products."); })
        .finally(() => { if (live) setPickerLoading(false); });
    }, 180);
    return () => { live = false; clearTimeout(timer); };
  }, [pickerOpen, pickerQuery, pickerSelectedOnly, pickerPage, selectedIds]);

  function update(patch: Partial<Category>) { setForm((current) => current && { ...current, ...patch }); setMessage(""); }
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
      const result = await adminRequest<{ category: Category }>(`/categories/${id}`, {
        method: "PATCH", body: JSON.stringify({ name: form.name, slug: form.slug, imageId: form.imageId, parentId: form.parentId, status: form.status, productIds: form.productIds }),
      });
      setCategory(result.category); setForm(result.category);
      setCategories((current) => current.map((item) => item.id === result.category.id ? result.category : item));
      setMessage("Category saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save category."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!category || children.length || confirmName !== category.name) return;
    setBusy(true); setError("");
    try { await adminRequest(`/categories/${id}`, { method: "DELETE", body: JSON.stringify({ confirmName }) }); router.push("/admin/categories"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete category."); setBusy(false); }
  }

  return <section className="collection-detail-page category-detail-page">
    <div className="head collection-detail-head"><div><Link className="btn" href="/admin/categories">← Categories</Link><div className="eyebrow">CATALOG <span>·</span> CATEGORY</div><h1>{form?.name || "Category"}</h1><p className="muted">Organize the category and the products assigned directly to it.</p></div>{canEdit && form ? <button className="btn primary" type="button" disabled={busy || uploading} onClick={save}>{busy ? "Saving…" : "Save changes"}</button> : null}</div>
    {error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}
    {message ? <p className="taxonomy-success" role="status">{message}</p> : null}
    {!form ? <p className="muted">{error ? "" : "Loading category…"}</p> : <div className="collection-detail-grid"><div className="collection-detail-main">
      <div className="box collection-identity"><div className="collection-cover">{form.imageUrl ? <Image src={form.imageUrl} alt="Category cover" width={190} height={190} unoptimized /> : <div className="collection-cover-empty">Add a category image</div>}{canEdit ? <div className="collection-cover-actions"><label className="btn">{uploading ? "Uploading…" : form.imageId ? "Replace image" : "Upload image"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={uploadImage} /></label>{form.imageId ? <button className="btn" type="button" onClick={() => update({ imageId: null, imageUrl: null })}>Remove</button> : null}</div> : null}</div><div className="collection-identity-fields"><div className="field"><label htmlFor="category-name">Name</label><input id="category-name" className="input" maxLength={120} value={form.name} onChange={(event) => changeName(event.target.value)} disabled={!canEdit} /></div><div className="field"><label htmlFor="category-parent">Parent category</label><select id="category-parent" value={form.parentId ?? ""} onChange={(event) => update({ parentId: event.target.value || null })} disabled={!canEdit}><option value="">None · top level</option>{categories.filter((item) => !blockedParents.has(item.id)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><small className="muted">Choose where this category appears in storefront navigation.</small></div></div></div>
      <div className="box collection-products"><div className="collection-products-heading"><div><h3>Direct products <span>{form.productIds.length}</span></h3><p className="muted">Manage products in this category. Products in child categories appear in storefront browsing automatically.</p></div>{canEdit ? <button className="btn" type="button" onClick={() => { setPickerOpen(true); setPickerPage(1); }}>Manage products</button> : null}</div>
        {productsLoading ? <p className="muted">Loading products…</p> : products.length ? <div className="collection-product-grid">{products.map((product) => <article className="collection-product-card" key={product.id}><div className="collection-product-image"><span aria-hidden="true">{product.title.slice(0, 1).toUpperCase()}</span>{product.imageUrl ? <Image src={product.imageUrl} alt="" width={240} height={220} unoptimized onError={(event) => { event.currentTarget.hidden = true; }} /> : null}</div><div className="collection-product-info"><strong>{product.title}</strong><span>{product.status === "demo" ? "Demo product" : product.status}</span></div>{canEdit ? <button type="button" className="collection-product-remove" aria-label={`Remove ${product.title} from category`} onClick={() => toggleProduct(product.id)}>×</button> : null}</article>)}</div> : <div className="collection-products-empty"><strong>No directly assigned products</strong><p className="muted">Choose products to show them in this category.</p>{canEdit ? <button className="btn" type="button" onClick={() => setPickerOpen(true)}>Choose products</button> : null}</div>}
        {total > PAGE_SIZE ? <div className="collection-products-pagination"><span>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}</span><div><button className="btn" type="button" disabled={page === 1 || productsLoading} onClick={() => setPage(page - 1)}>Previous</button><button className="btn" type="button" disabled={page * PAGE_SIZE >= total || productsLoading} onClick={() => setPage(page + 1)}>Next</button></div></div> : null}
      </div>
    </div><aside className="collection-detail-side"><div className="box"><h3>Publishing</h3><p className="muted">Control whether this category appears in storefront browsing.</p><select aria-label="Category visibility" value={form.status} onChange={(event) => update({ status: event.target.value as Category["status"] })} disabled={!canEdit}><option value="active">Active</option><option value="hidden">Hidden</option></select><div className="collection-status-summary"><Tag tone={form.status === "active" ? "green" : "neutral"}>{form.status}</Tag><span>{form.productCount} products including children</span></div></div><div className="box category-children"><h3>Subcategories <span>{children.length}</span></h3>{children.length ? <div className="category-children-list">{children.map((child) => <Link key={child.id} href={`/admin/categories/${child.id}`}>{child.name}<span>↗</span></Link>)}</div> : <p className="muted">No subcategories yet.</p>}</div><div className="box"><h3>Search listing</h3><div className="field"><label htmlFor="category-slug">URL slug</label><input id="category-slug" className="input" value={form.slug} maxLength={80} onChange={(event) => update({ slug: slugify(event.target.value) })} disabled={!canEdit} /></div><p className="muted">Changing the slug changes links to this category.</p></div>{canEdit ? <div className="box collection-danger"><h3>Delete category</h3>{children.length ? <p>Move or delete its {children.length} subcategories before deleting this category.</p> : deleting ? <><p>Type <strong>{category?.name}</strong> to confirm deletion.</p><input className="input" aria-label="Confirm category name" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" /><div><button className="btn" type="button" onClick={() => { setDeleting(false); setConfirmName(""); }}>Cancel</button><button className="btn taxonomy-danger" type="button" disabled={busy || confirmName !== category?.name} onClick={remove}>Delete permanently</button></div></> : <button className="btn" type="button" onClick={() => setDeleting(true)}>Delete category…</button>}</div> : null}</aside></div>}
    {pickerOpen && form ? <div className="modal show" role="dialog" aria-modal="true" aria-label="Choose category products"><div className="modalbox collection-picker-modal"><div className="collection-picker-head"><div><h2>Choose products</h2><p className="muted">{form.productIds.length} selected · changes save with the category</p></div><button className="btn" type="button" onClick={() => setPickerOpen(false)}>Done</button></div><div className="collection-picker-toolbar"><input className="input" type="search" aria-label="Search products" placeholder="Search by name, ID, or category" value={pickerQuery} onChange={(event) => { setPickerQuery(event.target.value); setPickerPage(1); }} /><label><input type="checkbox" checked={pickerSelectedOnly} onChange={(event) => { setPickerSelectedOnly(event.target.checked); setPickerPage(1); }} /> Selected only</label></div><div className="collection-picker-list">{pickerLoading ? <p className="muted">Searching products…</p> : pickerItems.length ? pickerItems.map((product) => <label className="collection-picker-row" key={product.id}><input type="checkbox" checked={form.productIds.includes(product.id)} onChange={() => toggleProduct(product.id)} /><span className="collection-picker-thumb">{product.title.slice(0, 1).toUpperCase()}{product.imageUrl ? <Image src={product.imageUrl} alt="" width={52} height={52} unoptimized onError={(event) => { event.currentTarget.hidden = true; }} /> : null}</span><span className="collection-picker-name"><strong>{product.title}</strong><small>{product.category} · {product.status}</small></span></label>) : <p className="muted">No products match this search.</p>}</div>{pickerError ? <p className="taxonomy-alert" role="alert">{pickerError}</p> : null}<div className="collection-products-pagination"><span>{pickerTotal ? `${(pickerPage - 1) * PICKER_SIZE + 1}–${Math.min(pickerPage * PICKER_SIZE, pickerTotal)} of ${pickerTotal}` : "0 products"}</span><div><button className="btn" type="button" disabled={pickerPage === 1 || pickerLoading} onClick={() => setPickerPage(pickerPage - 1)}>Previous</button><button className="btn" type="button" disabled={pickerPage * PICKER_SIZE >= pickerTotal || pickerLoading} onClick={() => setPickerPage(pickerPage + 1)}>Next</button></div></div></div></div> : null}
  </section>;
}
