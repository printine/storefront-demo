"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, ChevronRight, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { MENU_LOCATIONS, flattenMenu, safeMenuUrl, validateMenuItems, type MenuItem, type MenuLocation, type MenuResource, type StoreMenu } from "@/lib/menus";

type Draft = Pick<StoreMenu, "title" | "handle" | "items" | "placement">;
type Editing = { item: MenuItem; parentId: string | null; adding: boolean };
const blank: Draft = { title: "", handle: "", items: [], placement: null };
const slugify = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
function removeItem(items: MenuItem[], id: string): MenuItem[] { return items.filter((item) => item.id !== id).map((item) => ({ ...item, children: removeItem(item.children, id) })); }
function appendItem(items: MenuItem[], item: MenuItem, parentId: string | null): MenuItem[] {
  if (!parentId) return [...items, item];
  return items.map((row) => ({ ...row, children: row.id === parentId ? [...row.children, item] : appendItem(row.children, item, parentId) }));
}
function replaceItem(items: MenuItem[], updated: MenuItem): MenuItem[] { return items.map((item) => item.id === updated.id ? updated : { ...item, children: replaceItem(item.children, updated) }); }
function reorderItems(items: MenuItem[], id: string, targetId: string): MenuItem[] {
  const from = items.findIndex((item) => item.id === id), to = items.findIndex((item) => item.id === targetId);
  if (from >= 0 && to >= 0) { const copy = [...items]; copy.splice(to, 0, ...copy.splice(from, 1)); return copy; }
  return items.map((item) => ({ ...item, children: reorderItems(item.children, id, targetId) }));
}

function MenuDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector<HTMLInputElement>("input")?.focus(); }, []);
  return <dialog ref={ref} className="menu-dialog" aria-label={title} onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="menu-dialog-head"><h2>{title}</h2><button className="menus-icon-button" aria-label="Close dialog" onClick={close}><X size={19} /></button></div>{children}
  </dialog>;
}

function SortableMenuRow({ item, depth, index, count, canEdit, link, unavailable, onEdit, onRemove, onMove, onChild }: {
  item: MenuItem; depth: number; index: number; count: number; canEdit: boolean; link: string; unavailable: boolean;
  onEdit: () => void; onRemove: () => void; onMove: (direction: number) => void; onChild: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !canEdit });
  return <div ref={setNodeRef} className={`menu-editor-row ${isDragging ? "dragging" : ""}`} style={{ transform: CSS.Transform.toString(transform), transition, marginLeft: depth * 24 }}>
    {canEdit ? <button className="menus-drag" aria-label={`Reorder ${item.label}`} title="Drag to reorder, or press Space and use arrow keys" {...attributes} {...listeners}><GripVertical size={19} /></button> : null}
    <div className="menu-editor-row-copy"><strong>{depth > 0 ? <ChevronRight size={13} aria-hidden="true" /> : null}{item.label}</strong><small className={unavailable ? "menus-missing" : undefined}>{unavailable ? "Unavailable link · choose a replacement" : link === "#" ? "Group heading" : link}</small></div>
    {canEdit ? <div className="menu-row-actions">
      <button className="menus-icon-button menu-move-button" aria-label={`Move ${item.label} up`} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={15} /></button>
      <button className="menus-icon-button menu-move-button" aria-label={`Move ${item.label} down`} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown size={15} /></button>
      {depth < 2 ? <button className="menus-icon-button" aria-label={`Add child to ${item.label}`} onClick={onChild}><Plus size={16} /></button> : null}
      <button className="menus-icon-button" aria-label={`Edit ${item.label}`} onClick={onEdit}><Pencil size={15} /></button>
      <button className="menus-icon-button menus-danger" aria-label={`Remove ${item.label}`} onClick={onRemove}><Trash2 size={15} /></button>
    </div> : null}
  </div>;
}

export function MenuEditor({ id, created = false }: { id?: string; created?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(blank);
  const [saved, setSaved] = useState<StoreMenu | null>(null);
  const [resources, setResources] = useState<MenuResource[]>([]);
  const [otherMenus, setOtherMenus] = useState<StoreMenu[]>([]);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(created ? "Menu created. Your navigation is ready to edit." : "");
  const [handleTouched, setHandleTouched] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState<MenuItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [resourceSearch, setResourceSearch] = useState("");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const canEdit = Boolean((actor?.role === "owner" || actor?.role === "admin")) && !busy;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ? { title: saved.title, handle: saved.handle, items: saved.items, placement: saved.placement } : blank);
  const flat = flattenMenu(draft.items);
  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<{ menus: StoreMenu[] }>("/menus"), adminRequest<{ resources: MenuResource[] }>("/menus/resources"), adminRequest<{ user: SessionUser }>("/me")])
      .then(([result, links, session]) => {
        if (!active) return;
        setOtherMenus(result.menus); setResources(links.resources); setActor(session.user);
        if (id) { const menu = result.menus.find((row) => row.id === id); if (!menu) throw new Error("Menu not found."); setSaved(menu); setDraft({ title: menu.title, handle: menu.handle, items: menu.items, placement: menu.placement }); }
      }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load menu."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function update(value: Partial<Draft>) { setDraft((current) => ({ ...current, ...value })); setMessage(""); setError(""); }
  function add(parentId: string | null = null) {
    setEditing({ adding: true, parentId, item: { id: `item_${crypto.randomUUID()}`, label: "", kind: "page", target: "", children: [] } });
    setDialogError(""); setResourceSearch("");
  }
  function move(id: string, direction: number) {
    const row = flat.find(({ item }) => item.id === id)!;
    const siblings = row.parentId ? flat.find(({ item }) => item.id === row.parentId)!.item.children : draft.items;
    const sibling = siblings[siblings.findIndex((item) => item.id === id) + direction];
    if (sibling) update({ items: reorderItems(draft.items, id, sibling.id) });
  }
  function dragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    const active = flat.find(({ item }) => item.id === event.active.id), over = flat.find(({ item }) => item.id === event.over!.id);
    if (active?.parentId !== over?.parentId) { setError("Drag items within the same level. Use Edit → Parent item to change their level."); return; }
    update({ items: reorderItems(draft.items, String(event.active.id), String(event.over.id)) });
  }
  function applyItem(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    try {
      const old = flat.find(({ item }) => item.id === editing.item.id);
      const items = !editing.adding && old?.parentId === editing.parentId ? replaceItem(draft.items, editing.item) : appendItem(removeItem(draft.items, editing.item.id), editing.item, editing.parentId);
      update({ items: validateMenuItems(items) }); setEditing(null);
    } catch (cause) { setDialogError((cause as Error).message); }
  }
  async function save() {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<{ menu: StoreMenu }>(id ? `/menus/${id}` : "/menus", { method: id ? "PATCH" : "POST", body: JSON.stringify({ ...draft, revision: saved?.revision }) });
      setSaved(result.menu); setDraft({ title: result.menu.title, handle: result.menu.handle, items: result.menu.items, placement: result.menu.placement });
      setOtherMenus((current) => [...current.filter((menu) => menu.id !== result.menu.id).map((menu) => menu.placement && menu.placement === result.menu.placement ? { ...menu, placement: null } : menu), result.menu]);
      setMessage("Menu saved. Your storefront navigation has been updated.");
      if (!id) router.replace(`/admin/menus/${result.menu.id}?created=1`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save menu."); }
    finally { setBusy(false); }
  }
  async function removeMenu() {
    if (!saved) return;
    setBusy(true); setDialogError("");
    try { await adminRequest(`/menus/${saved.id}`, { method: "DELETE", body: JSON.stringify({ confirmTitle, revision: saved.revision }) }); setDeleting(false); router.replace("/admin/menus"); }
    catch (cause) { setDialogError(cause instanceof Error ? cause.message : "Unable to delete menu."); }
    finally { setBusy(false); }
  }
  const descendantIds = new Set(editing ? flattenMenu(editing.item.children).map(({ item }) => item.id) : []);
  const subtreeDepth = editing ? Math.max(0, ...flattenMenu([editing.item]).map((row) => row.depth)) : 0;
  const parents = flat.filter(({ item, depth }) => item.id !== editing?.item.id && !descendantIds.has(item.id) && depth + subtreeDepth < 2);
  const assigned = otherMenus.find((menu) => menu.placement === draft.placement && menu.id !== id);
  if (loading) return <div className="box menus-empty" role="status">Loading menu…</div>;
  if (id && !saved) return <section><Link className="btn" href="/admin/menus">Back to menus</Link><p className="menus-alert" role="alert">{error}</p></section>;
  return <section className="menus-page menu-edit-page">
    <Link href="/admin/menus" className="menu-back" onClick={(event) => { if (dirty && !window.confirm("Discard your unsaved menu changes?")) event.preventDefault(); }}><ArrowLeft size={15} /> Menus</Link>
    <div className="head"><div><div className="admin-eyebrow">CONTENT · NAVIGATION</div><h1>{saved?.title || "Create menu"}</h1></div><div className="menu-head-actions">{dirty ? <span className="menu-unsaved">Unsaved changes</span> : null}{(actor?.role === "owner" || actor?.role === "admin") ? <button className="btn primary" disabled={!canEdit || !dirty || !draft.title || !draft.handle} onClick={save}>{busy ? "Saving…" : "Save menu"}</button> : null}</div></div>
    {error ? <div className="menus-alert" role="alert">{error}</div> : null}{message ? <div className="menus-success" role="status"><CheckCircle2 size={19} />{message}</div> : null}
    <div className="editor menu-editor-layout"><div className="stack">
      <section className="box"><h2>Menu details</h2><div className="field"><label htmlFor="menu-title">Title</label><input className="input" id="menu-title" maxLength={100} disabled={!canEdit} value={draft.title} placeholder="e.g. Main menu" onChange={(event) => update({ title: event.target.value, ...(!saved && !handleTouched ? { handle: slugify(event.target.value) } : {}) })} /></div>
        <div className="field"><label htmlFor="menu-handle">Handle</label><input className="input" id="menu-handle" maxLength={80} value={draft.handle} disabled={!canEdit || saved?.protected} onChange={(event) => { setHandleTouched(true); update({ handle: event.target.value }); }} /><p className="menus-help">{saved?.protected ? "This default menu’s handle stays fixed. Its title and items can be edited." : "A unique name for this menu. Use lowercase letters, numbers, and hyphens."}</p></div></section>
      <section className="box menu-items-box"><div className="menu-items-heading"><div><h2>Menu items</h2><p className="menus-help">Drag to reorder. Add child items to create up to three levels.</p></div><span>{flat.length} / 100</span></div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}><SortableContext items={flat.map(({ item }) => item.id)} strategy={verticalListSortingStrategy}>
          <div className="menu-editor-rows">{flat.map(({ item, depth, parentId }) => {
            const siblings = parentId ? flat.find((row) => row.item.id === parentId)!.item.children : draft.items;
            const resource = resources.find((row) => row.kind === item.kind && row.id === item.target);
            return <SortableMenuRow key={item.id} item={item} depth={depth} index={siblings.findIndex((row) => row.id === item.id)} count={siblings.length} canEdit={canEdit} link={item.kind === "url" ? item.target : resource?.title ?? item.target} unavailable={item.kind !== "url" && !resource?.available} onEdit={() => { setEditing({ item: structuredClone(item), parentId, adding: false }); setDialogError(""); setResourceSearch(""); }} onRemove={() => setRemoving(item)} onMove={(direction) => move(item.id, direction)} onChild={() => add(item.id)} />;
          })}</div></SortableContext></DndContext>
        {!flat.length ? <div className="menus-empty">Add links to products, collections, or pages.</div> : null}
        {canEdit ? <button className="menu-add-item" onClick={() => add()} disabled={flat.length >= 100}><Plus size={17} /> Add menu item</button> : null}
      </section>
    </div><aside className="stack"><section className="box"><h2>Display location</h2><label className="menus-sr-only" htmlFor="menu-placement">Display location</label><select id="menu-placement" className="input" disabled={!canEdit} value={draft.placement ?? ""} onChange={(event) => update({ placement: event.target.value ? event.target.value as MenuLocation : null })}><option value="">Not displayed</option>{Object.entries(MENU_LOCATIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      <p className="menus-help">Choose where this menu appears in your shop.</p>{assigned && draft.placement ? <div className="menu-placement-notice">Saving will replace <strong>{assigned.title}</strong> in {MENU_LOCATIONS[draft.placement].toLowerCase()}.</div> : null}
      <Link className="btn menu-preview-link" href={draft.placement === "account" ? "/account" : "/"} target="_blank">View storefront ↗</Link></section>
      <section className="box menu-tips"><h2>A clear path</h2><p>Keep names short and familiar. Group related links under a parent item.</p><div className="menu-tree-example"><strong>Shop</strong><span>↳ Apparel</span><small>↳ T-shirts</small></div><p>Unpublished or removed destinations won’t appear in your storefront.</p></section>
      {saved && !saved.protected && (actor?.role === "owner" || actor?.role === "admin") ? <button className="btn menus-danger" disabled={busy || dirty || Boolean(saved.placement)} onClick={() => { setDeleting(true); setDialogError(""); setConfirmTitle(""); }}>Delete menu</button> : null}
      {saved && !saved.protected && saved.placement ? <p className="menus-help">To delete this menu, choose Not displayed and save first.</p> : null}
    </aside></div>
    {editing ? <MenuDialog title={editing.adding ? "Add menu item" : "Edit menu item"} close={() => setEditing(null)}><form onSubmit={applyItem}>
      <div className="menu-dialog-body"><div className="field"><label htmlFor="menu-item-label">Name</label><input id="menu-item-label" className="input" autoFocus required maxLength={100} value={editing.item.label} onChange={(event) => setEditing({ ...editing, item: { ...editing.item, label: event.target.value } })} /></div>
        <div className="field"><label htmlFor="menu-link-kind">Link to</label><select className="input" id="menu-link-kind" value={editing.item.kind} onChange={(event) => { setResourceSearch(""); setEditing({ ...editing, item: { ...editing.item, kind: event.target.value as MenuItem["kind"], target: "" } }); }}><option value="page">Pages & store links</option><option value="product">Products</option><option value="category">Categories</option><option value="collection">Collections</option><option value="url">Web address, email, or group heading</option></select></div>
        {editing.item.kind === "url" ? <div className="field"><label htmlFor="menu-item-url">Link</label><input id="menu-item-url" className="input" required maxLength={2048} placeholder="https://example.com or #" value={editing.item.target} onChange={(event) => setEditing({ ...editing, item: { ...editing.item, target: event.target.value } })} /><p className="menus-help">Use # for a group heading. Site paths and mailto: email links are also supported.</p></div> : <div className="menu-resource-picker">
          <input className="input" aria-label="Search destinations" placeholder="Search destinations…" value={resourceSearch} onChange={(event) => setResourceSearch(event.target.value)} />
          <div className="menu-resource-list" role="radiogroup" aria-label="Choose a destination">{resources.filter((resource) => resource.kind === editing.item.kind && resource.title.toLowerCase().includes(resourceSearch.toLowerCase())).map((resource) => <label key={`${resource.kind}:${resource.id}`} className={resource.id === editing.item.target ? "selected" : ""}><input type="radio" name="menu-destination" checked={resource.id === editing.item.target} onChange={() => setEditing({ ...editing, item: { ...editing.item, target: resource.id, label: editing.item.label || resource.title } })} /><span><strong>{resource.title}</strong><small>{resource.available ? resource.href : "Unpublished / hidden · not visible in the shop"}</small></span></label>)}{!resources.some((resource) => resource.kind === editing.item.kind && resource.title.toLowerCase().includes(resourceSearch.toLowerCase())) ? <p className="menus-empty">No destinations found.</p> : null}</div>
        </div>}
        <div className="field"><label htmlFor="menu-item-parent">Parent item</label><select className="input" id="menu-item-parent" value={editing.parentId ?? ""} onChange={(event) => setEditing({ ...editing, parentId: event.target.value || null })}><option value="">None · top level</option>{parents.map(({ item, depth }) => <option key={item.id} value={item.id}>{"— ".repeat(depth)}{item.label}</option>)}</select></div>
        {dialogError ? <p className="menus-alert" role="alert">{dialogError}</p> : null}</div>
      <div className="menu-dialog-actions"><button className="btn" type="button" onClick={() => setEditing(null)}>Cancel</button><button className="btn primary" type="submit" disabled={!editing.item.label.trim() || !editing.item.target || (editing.item.kind === "url" && !safeMenuUrl(editing.item.target))}>{editing.adding ? "Add" : "Apply"}</button></div>
    </form></MenuDialog> : null}
    {removing ? <MenuDialog title="Remove menu item?" close={() => setRemoving(null)}><div className="menu-dialog-body"><p>Remove <strong>{removing.label}</strong>{removing.children.length ? " and all of its child items" : ""} from this menu? Save the menu to publish this change.</p></div><div className="menu-dialog-actions"><button className="btn" onClick={() => setRemoving(null)}>Cancel</button><button className="btn menus-danger" onClick={() => { update({ items: removeItem(draft.items, removing.id) }); setRemoving(null); }}>Remove</button></div></MenuDialog> : null}
    {deleting && saved ? <MenuDialog title="Delete menu?" close={() => { if (!busy) setDeleting(false); }}><div className="menu-dialog-body"><p>This permanently deletes <strong>{saved.title}</strong>. Enter its title to confirm.</p><input className="input" aria-label="Confirm menu title" value={confirmTitle} onChange={(event) => setConfirmTitle(event.target.value)} autoFocus />{dialogError ? <p className="menus-alert" role="alert">{dialogError}</p> : null}</div><div className="menu-dialog-actions"><button className="btn" disabled={busy} onClick={() => setDeleting(false)}>Cancel</button><button className="btn menus-danger" disabled={busy || confirmTitle !== saved.title} onClick={removeMenu}>{busy ? "Deleting…" : "Delete menu"}</button></div></MenuDialog> : null}
  </section>;
}
