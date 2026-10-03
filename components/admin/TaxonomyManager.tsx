"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";
import type { Category, Collection } from "@/lib/server/catalog";

type Kind = "categories" | "collections";
type Item = Category | Collection;
type ProductResult = { id: string; title: string; category: string; fromPrice: number | null };
type Form = { id: string | null; name: string; slug: string; imageId: string | null; imageUrl: string | null; parentId: string; description: string; status: "active" | "hidden"; productIds: string[] };
const blankForm: Form = { id: null, name: "", slug: "", imageId: null, imageUrl: null, parentId: "", description: "", status: "active", productIds: [] };
const slugify = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const IMAGE_LIMIT = 3 * 1024 * 1024;

function SortableTaxonomyRow({ item, isCategory, byId, canEdit, reordering, onEdit, onDelete }: {
  item: Item; isCategory: boolean; byId: Map<string, string>; canEdit: boolean; reordering: boolean;
  onEdit: (item: Item) => void; onDelete: (item: Item) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !canEdit || reordering });
  return <tr ref={setNodeRef} className={isDragging ? "taxonomy-row-dragging" : undefined} style={{ transform: CSS.Transform.toString(transform), transition }}>
    {canEdit ? <td className="taxonomy-sort-cell"><button type="button" className="taxonomy-drag-handle" title="Drag to reorder; use Space and arrow keys with a keyboard" aria-label={`Reorder ${item.name}`} disabled={reordering} {...attributes} {...listeners}>⠿</button></td> : null}
    <td><div className="taxonomy-name">{item.imageUrl ? <Image src={item.imageUrl} alt="" width={42} height={42} unoptimized /> : <span className="taxonomy-image-placeholder">{item.name.slice(0, 1).toUpperCase()}</span>}{isCategory ? <b>{item.name}</b> : <Link href={`/admin/collections/${item.id}`}><b>{item.name}</b></Link>}</div></td>
    <td>{isCategory ? ("parentId" in item ? byId.get(item.parentId ?? "") ?? "—" : "—") : ("description" in item ? item.description || "—" : "—")}</td>
    <td>{item.productCount}</td><td><Tag tone={item.status === "active" ? "green" : "neutral"}>{item.status}</Tag></td><td><code>{item.slug}</code></td>
    {canEdit ? <td className="taxonomy-actions">{isCategory ? <button className="btn" onClick={() => onEdit(item)}>Edit</button> : <Link className="btn" href={`/admin/collections/${item.id}`}>Open</Link>}<button className="btn" onClick={() => onDelete(item)}>Delete</button></td> : null}
  </tr>;
}

export function TaxonomyManager({ kind }: { kind: Kind }) {
  const isCategory = kind === "categories";
  const label = isCategory ? "Category" : "Collection";
  const [rows, setRows] = useState<Item[]>([]);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [matches, setMatches] = useState<ProductResult[]>([]);
  const [total, setTotal] = useState(0);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const pageSize = 8;
  const selectedProductIds = form?.productIds;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function reload() {
    const result = await adminRequest<{ categories?: Category[]; collections?: Collection[] }>(`/${kind}`);
    setRows(result[kind] ?? []);
  }

  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<{ categories?: Category[]; collections?: Collection[] }>(`/${kind}`), adminRequest<{ user: SessionUser }>("/me")])
      .then(([result, session]) => { if (active) { setRows(result[kind] ?? []); setActor(session.user); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load catalog."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [kind]);

  useEffect(() => {
    if (!pickerOpen || !selectedProductIds) return;
    let active = true;
    const timer = setTimeout(() => {
      setPickerLoading(true); setPickerError("");
      adminRequest<{ items: ProductResult[]; total: number }>("/catalog-products/search", {
        method: "POST", body: JSON.stringify({ q: query, page, pageSize, selectedOnly, selectedIds: selectedProductIds }),
      }).then((result) => {
        if (!active) return;
        setMatches(result.items); setTotal(result.total);
        if (page > 1 && (page - 1) * pageSize >= result.total) setPage(Math.max(1, Math.ceil(result.total / pageSize)));
      }).catch((cause) => { if (active) setPickerError(cause instanceof Error ? cause.message : "Unable to search products."); })
        .finally(() => { if (active) setPickerLoading(false); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [pickerOpen, query, page, selectedOnly, selectedProductIds]);

  function openForm(item?: Item) {
    setForm(item ? { id: item.id, name: item.name, slug: item.slug, imageId: item.imageId, imageUrl: item.imageUrl,
      parentId: "parentId" in item ? item.parentId ?? "" : "", description: "description" in item ? item.description : "", status: item.status, productIds: [...item.productIds] } : { ...blankForm });
    setPickerOpen(false); setQuery(""); setPage(1); setSelectedOnly(false); setError(""); setMessage("");
  }

  function changeName(value: string) {
    setForm((current) => current && { ...current, name: value, slug: current.slug === slugify(current.name) ? slugify(value) : current.slug });
  }

  function toggleProduct(id: string) {
    setForm((current) => current && { ...current, productIds: current.productIds.includes(id) ? current.productIds.filter((value) => value !== id) : [...current.productIds, id] });
  }

  async function uploadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(["image/jpeg", "image/png", "image/webp"].includes(file.type)) || file.size > IMAGE_LIMIT) {
      setError("Choose a JPEG, PNG, or WebP image no larger than 3 MB."); return;
    }
    setUploading(true); setError("");
    try {
      const body = new FormData(); body.append("image", file);
      const response = await fetch("/api/admin/catalog-images", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body });
      const result = await response.json() as { imageId?: string; imageUrl?: string; error?: string };
      if (!response.ok || !result.imageId || !result.imageUrl) throw new Error(result.error || "Unable to upload image.");
      setForm((current) => current && { ...current, imageId: result.imageId!, imageUrl: result.imageUrl! });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to upload image."); }
    finally { setUploading(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || pickerOpen || uploading) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const payload = { name: form.name, slug: form.slug, imageId: form.imageId, status: form.status, productIds: form.productIds,
        ...(isCategory ? { parentId: form.parentId || null } : { description: form.description }) };
      await adminRequest(`/${kind}${form.id ? `/${form.id}` : ""}`, { method: form.id ? "PATCH" : "POST", body: JSON.stringify(payload) });
      setForm(null); await reload(); setMessage(`${label} saved.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Unable to save ${label.toLowerCase()}.`); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!deleting || confirmName !== deleting.name) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await adminRequest(`/${kind}/${deleting.id}`, { method: "DELETE", body: JSON.stringify({ confirmName }) });
      setDeleting(null); setConfirmName(""); await reload(); setMessage(`${label} deleted.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : `Unable to delete ${label.toLowerCase()}.`); }
    finally { setBusy(false); }
  }

  async function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || reordering) return;
    const from = rows.findIndex((item) => item.id === active.id);
    const to = rows.findIndex((item) => item.id === over.id);
    if (from < 0 || to < 0) return;
    const previous = rows;
    const next = arrayMove(rows, from, to);
    setRows(next);
    setReordering(true); setError(""); setMessage("");
    try {
      await adminRequest("/catalog-order", { method: "POST", body: JSON.stringify({ kind, ids: next.map((item) => item.id), previousIds: previous.map((item) => item.id) }) });
      setRows(next.map((item, index) => ({ ...item, sortOrder: index })));
      setMessage("Order saved.");
    } catch (cause) {
      setRows(previous);
      setError(cause instanceof Error ? cause.message : "Unable to save order.");
    } finally { setReordering(false); }
  }

  const categories = rows.filter((row): row is Category => "parentId" in row);
  const byId = new Map(categories.map((row) => [row.id, row.name]));
  const canEdit = actor?.role === "owner" || actor?.role === "admin";

  return <section className="taxonomy-page">
    <div className="head"><div><div className="eyebrow">CATALOG <span>·</span> {isCategory ? "NAVIGATION" : "CURATION"}</div><h1>{kind === "categories" ? "Categories" : "Collections"}</h1><div className="muted">{isCategory ? "Organize storefront browsing with parent and child categories." : "Create curated groups of storefront products."}</div>{canEdit ? <div className="taxonomy-sort-hint">Drag the handle to reorder. Changes save automatically.</div> : null}</div>
      {canEdit ? <button className="btn primary" onClick={() => openForm()}>+ Add {label.toLowerCase()}</button> : null}</div>
    {error && !form && !deleting ? <p className="taxonomy-alert" role="alert">{error}</p> : null}
    {message ? <p className="taxonomy-success" role="status">{message}</p> : null}
    <div className="panel"><DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}><table><thead><tr>{canEdit ? <th className="taxonomy-sort-cell" aria-label="Order" /> : null}<th>Name</th>{isCategory ? <th>Parent</th> : <th>Description</th>}<th>Products</th><th>Status</th><th>Slug</th>{canEdit ? <th>Action</th> : null}</tr></thead><SortableContext items={rows.map((item) => item.id)} strategy={verticalListSortingStrategy}><tbody>
      {loading ? <tr><td colSpan={canEdit ? 7 : 5} className="empty-table">Loading {kind}…</td></tr> : null}
      {!loading && rows.length === 0 ? <tr><td colSpan={canEdit ? 7 : 5} className="empty-table">No {kind} yet. Add one to organize the storefront.</td></tr> : null}
      {rows.map((item) => <SortableTaxonomyRow key={item.id} item={item} isCategory={isCategory} byId={byId} canEdit={canEdit} reordering={reordering} onEdit={openForm} onDelete={(selected) => { setDeleting(selected); setConfirmName(""); setError(""); setMessage(""); }} />)}
    </tbody></SortableContext></table></DndContext></div>

    {form ? <div className="modal show" role="dialog" aria-modal="true" aria-label={`${form.id ? "Edit" : "Add"} ${label.toLowerCase()}`}><form className="modalbox taxonomy-form" onSubmit={submit}>
      <div className="taxonomy-form-heading"><div><h2>{form.id ? "Edit" : "Add"} {label.toLowerCase()}</h2><p className="muted">{pickerOpen ? "Search the catalog, then choose the products for this group." : "Set the details and choose an image for storefront browsing."}</p></div><button className="btn" type="button" onClick={() => { setForm(null); setPickerOpen(false); setError(""); }}>✕</button></div>
      {pickerOpen ? <div className="taxonomy-picker">
        <div className="taxonomy-picker-summary"><strong>{form.productIds.length} selected</strong><button className="btn" type="button" onClick={() => { setPickerOpen(false); setQuery(""); setPage(1); }}>Done selecting</button></div>
        <div className="taxonomy-picker-toolbar"><input className="input" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} placeholder="Search by name, product ID, or category" aria-label="Search products" /><label><input type="checkbox" checked={selectedOnly} onChange={(event) => { setSelectedOnly(event.target.checked); setPage(1); }} /> Selected only</label></div>
        <div className="taxonomy-picker-list">{pickerLoading ? <p className="muted">Searching products…</p> : matches.length ? matches.map((product) => <label key={product.id} className="taxonomy-picker-row"><input type="checkbox" checked={form.productIds.includes(product.id)} onChange={() => toggleProduct(product.id)} /><span><strong>{product.title}</strong><small>{product.category} · {product.id}</small></span><em>{product.fromPrice === null ? "Unpriced" : `$${product.fromPrice.toFixed(2)}`}</em></label>) : <p className="muted">{selectedOnly ? "No selected products match this search." : "No products found. Try another search."}</p>}</div>
        {pickerError ? <p className="taxonomy-alert" role="alert">{pickerError}</p> : null}
        <div className="taxonomy-picker-footer"><span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : "0 products"}</span><div><button className="btn" type="button" disabled={page <= 1 || pickerLoading} onClick={() => setPage(page - 1)}>Previous</button><button className="btn" type="button" disabled={page * pageSize >= total || pickerLoading} onClick={() => setPage(page + 1)}>Next</button></div></div>
      </div> : <>
        <div className="field"><label htmlFor="taxonomy-name">Name</label><input id="taxonomy-name" className="input" value={form.name} onChange={(event) => changeName(event.target.value)} required maxLength={120} /></div>
        <div className="field"><label htmlFor="taxonomy-slug">Slug</label><input id="taxonomy-slug" className="input" value={form.slug} onChange={(event) => setForm({ ...form, slug: slugify(event.target.value) })} required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" /><small className="muted">Used in storefront URLs; changing it changes those links.</small></div>
        <div className="field"><label>Image</label><div className="taxonomy-image-field">{form.imageUrl ? <Image src={form.imageUrl} alt={`${label} preview`} width={106} height={106} unoptimized /> : <div className="taxonomy-image-empty">No image</div>}<div><label htmlFor="taxonomy-image-file" className="btn taxonomy-upload-button">{uploading ? "Uploading…" : form.imageId ? "Replace image" : "Upload image"}</label><input id="taxonomy-image-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadImage} disabled={uploading} className="taxonomy-file-input" />{form.imageId ? <button className="taxonomy-remove-image" type="button" onClick={() => setForm({ ...form, imageId: null, imageUrl: null })}>Remove image</button> : null}<small className="muted">JPEG, PNG or WebP · up to 3 MB</small></div></div></div>
        {isCategory ? <div className="field"><label htmlFor="taxonomy-parent">Parent category</label><select id="taxonomy-parent" value={form.parentId} onChange={(event) => setForm({ ...form, parentId: event.target.value })}><option value="">None · top level</option>{categories.filter((item) => item.id !== form.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div> : <div className="field"><label htmlFor="taxonomy-description">Description</label><textarea id="taxonomy-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={500} placeholder="Optional note for the collection" /></div>}
        <div className="field"><label htmlFor="taxonomy-status">Storefront visibility</label><select id="taxonomy-status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as Form["status"] })}><option value="active">Active · show in browsing</option><option value="hidden">Hidden · remove from browsing</option></select></div>
        <div className="taxonomy-product-summary"><div><strong>Products</strong><p className="muted">{form.productIds.length} selected. Search and browse in a dedicated picker.</p></div><button className="btn" type="button" onClick={() => { setPickerOpen(true); setPage(1); }}>Manage products ↗</button></div>
        {error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}
        <div className="taxonomy-form-actions"><button className="btn" type="button" disabled={busy || uploading} onClick={() => { setForm(null); setError(""); }}>Cancel</button><button className="btn primary" type="submit" disabled={busy || uploading}>{busy ? "Saving…" : form.id ? "Save changes" : `Create ${label.toLowerCase()}`}</button></div>
      </>}
    </form></div> : null}

    {deleting ? <div className="modal show" role="dialog" aria-modal="true" aria-label={`Delete ${label.toLowerCase()}`}><div className="modalbox taxonomy-delete-dialog"><h2>Delete {label.toLowerCase()}?</h2><p>This removes <strong>{deleting.name}</strong> and its product assignments. Type its exact name to confirm.</p><div className="field"><label htmlFor="taxonomy-confirm-name">{label} name</label><input id="taxonomy-confirm-name" className="input" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" placeholder={deleting.name} /></div>{error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}<div className="taxonomy-form-actions"><button className="btn" type="button" disabled={busy} onClick={() => { setDeleting(null); setError(""); }}>Cancel</button><button className="btn taxonomy-danger" type="button" disabled={busy || confirmName !== deleting.name} onClick={remove}>{busy ? "Deleting…" : "Delete permanently"}</button></div></div></div> : null}
  </section>;
}
