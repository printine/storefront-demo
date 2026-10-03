"use client";

import { useEffect, useRef, useState } from "react";

type Item = { id: string; name: string };

type PickerProps = {
  label: "Categories" | "Collections";
  items: Item[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  onCreate?: (name: string) => Promise<Item>;
  hideLabel?: boolean;
};

export function TaxonomyPicker({ label, items, selectedIds, onChange, onCreate, hideLabel = false }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const selected = items.filter((item) => selectedIds.includes(item.id));
  const results = items.filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function toggle(id: string) {
    onChange(selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id]);
  }

  async function create() {
    const name = newName.trim();
    if (!name || !onCreate || creating) return;
    setCreating(true); setError("");
    try {
      const item = await onCreate(name);
      onChange([...selectedIds, item.id]);
      setNewName(""); setQuery(""); setCreateOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create collection.");
    } finally { setCreating(false); }
  }

  return <div className="product-org-section" ref={root} onKeyDown={(event) => { if (event.key === "Escape") { setOpen(false); setCreateOpen(false); } }}>
    {!hideLabel ? <div className="product-org-label"><span>{label}</span><span className="product-org-count">{selectedIds.length || "None"}</span></div> : null}
    <div className="product-org-field" onClick={() => setOpen(true)}>
      {selected.length ? selected.map((item) => <span className="product-org-chip" key={item.id}>{item.name}<button type="button" aria-label={`Remove ${item.name} from ${label.toLowerCase()}`} onClick={(event) => { event.stopPropagation(); toggle(item.id); }}>×</button></span>) : <span className="product-org-placeholder">No {label.toLowerCase()} selected</span>}
      <button type="button" className="product-org-add" aria-label={`Choose ${label.toLowerCase()}`} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }}><span aria-hidden="true">＋</span> Add</button>
    </div>
    {open ? <div className="product-org-popover" role="group" aria-label={`Choose ${label.toLowerCase()}`}>
      <div className="product-org-popover-header"><strong>{label}</strong><button type="button" aria-label="Close picker" onClick={() => setOpen(false)}>×</button></div>
      <input ref={search} className="input" type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}…`} value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="product-org-options">{results.length ? results.map((item) => <label key={item.id} className="product-org-option"><input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggle(item.id)} /><span>{item.name}</span></label>) : <p className="muted product-org-empty">No {label.toLowerCase()} found.</p>}</div>
      {onCreate ? <div className="product-org-create">{createOpen ? <><input className="input" aria-label="New collection name" placeholder="Collection name" maxLength={120} value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); create(); } }} /><div><button className="btn primary" type="button" disabled={creating || !newName.trim()} onClick={create}>{creating ? "Creating…" : "Create"}</button><button className="btn" type="button" onClick={() => { setCreateOpen(false); setError(""); }}>Cancel</button></div></> : <button type="button" onClick={() => setCreateOpen(true)}>＋ Add new collection</button>}{error ? <p className="err" role="alert">{error}</p> : null}</div> : null}
      <div className="product-org-footer"><span>{selectedIds.length} selected</span><button className="btn" type="button" onClick={() => setOpen(false)}>Done</button></div>
    </div> : null}
  </div>;
}

export function ProductCategory({ categories, categoryIds, onCategoriesChange }: {
  categories: Item[];
  categoryIds: string[];
  onCategoriesChange: (ids: string[]) => void;
}) {
  return <div className="box product-category-card"><h3>Category</h3><TaxonomyPicker label="Categories" items={categories} selectedIds={categoryIds} onChange={onCategoriesChange} hideLabel /><p className="muted">Choose one or more categories for storefront browsing.</p></div>;
}

export function ProductOrganization({ collections, collectionIds, onCollectionsChange, onCreateCollection, tags, onTagsChange }: {
  collections: Item[];
  collectionIds: string[];
  onCollectionsChange: (ids: string[]) => void;
  onCreateCollection: (name: string) => Promise<Item>;
  tags: string[];
  onTagsChange: (tags: string[]) => void;
}) {
  const [tagDraft, setTagDraft] = useState("");
  function addTag() {
    const value = tagDraft.trim();
    if (value && !tags.includes(value)) onTagsChange([...tags, value]);
    setTagDraft("");
  }
  return <div className="box product-organization"><h3>Product organization</h3>
    <TaxonomyPicker label="Collections" items={collections} selectedIds={collectionIds} onChange={onCollectionsChange} onCreate={onCreateCollection} />
    <div className="product-org-section"><div className="product-org-label"><span>Tags</span><span className="product-org-count">{tags.length || "None"}</span></div><div className="product-org-tag-field">{tags.map((tag) => <span className="product-org-chip" key={tag}>{tag}<button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onTagsChange(tags.filter((value) => value !== tag))}>×</button></span>)}<input className="product-org-tag-input" aria-label="Add tag" placeholder={tags.length ? "Add a tag…" : "Type a tag and press Enter"} value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addTag(); } }} /><button type="button" className="product-org-tag-add" aria-label="Add tag" disabled={!tagDraft.trim()} onClick={addTag}>＋</button></div></div>
  </div>;
}
