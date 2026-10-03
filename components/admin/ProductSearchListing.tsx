"use client";

import { useState, useSyncExternalStore } from "react";

type Props = {
  title: string;
  description: string;
  slug: string;
  seoTitle: string;
  seoDescription: string;
  busy: boolean;
  onSlugChange: (value: string) => void;
  onSeoTitleChange: (value: string) => void;
  onSeoDescriptionChange: (value: string) => void;
  onSave: () => Promise<boolean>;
};

const subscribeOrigin = () => () => {};
const browserOrigin = () => window.location.origin;
const serverOrigin = () => "";

const handle = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-/, "");

export function ProductSearchListing({ title, description, slug, seoTitle, seoDescription, busy, onSlugChange, onSeoTitleChange, onSeoDescriptionChange, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const origin = useSyncExternalStore(subscribeOrigin, browserOrigin, serverOrigin);
  const displayTitle = seoTitle.trim() || title.trim();
  const displayDescription = (seoDescription.trim() || description.trim()).slice(0, 160);
  const path = `/products/printine/${slug || "url-handle"}`;
  const previewUrl = `${origin}${path}`;
  return <section className="box product-search-listing" aria-labelledby="product-search-listing-title">
    <div className="product-search-listing__head"><h3 id="product-search-listing-title">Search engine listing</h3><button type="button" className="product-search-listing__edit" aria-label={editing ? "Close search listing editor" : "Edit search listing"} aria-expanded={editing} aria-controls="product-search-listing-editor" onClick={() => setEditing((open) => !open)}>{editing ? "Close" : "✎ Edit"}</button></div>
    {displayTitle && displayDescription ? <div className="product-search-listing__preview"><span className="product-search-listing__site">Canvas &amp; Co.</span><span className="product-search-listing__url">{previewUrl}</span><strong>{displayTitle}</strong><p>{displayDescription}</p></div> : <p className="product-search-listing__empty">Add a page title and meta description to preview how this product may appear in search results.</p>}
    {editing ? <div className="product-search-listing__editor" id="product-search-listing-editor">
      <div className="field"><label htmlFor="product-seo-title">Page title</label><input id="product-seo-title" className="input" value={seoTitle} placeholder={title} maxLength={200} onChange={(event) => onSeoTitleChange(event.target.value)} /><small className={seoTitle.length > 70 ? "is-over" : ""}>{seoTitle.length} of 70 recommended characters</small></div>
      <div className="field"><label htmlFor="product-seo-description">Meta description</label><textarea id="product-seo-description" value={seoDescription} placeholder={description || "Describe this product for search results"} maxLength={400} rows={4} onChange={(event) => onSeoDescriptionChange(event.target.value)} /><small className={seoDescription.length > 160 ? "is-over" : ""}>{seoDescription.length} of 160 recommended characters</small></div>
      <div className="field"><label htmlFor="product-slug">URL handle</label><div className="product-search-listing__handle"><span>/products/printine/</span><input id="product-slug" className="input" value={slug} maxLength={100} onChange={(event) => onSlugChange(handle(event.target.value))} /></div><small>{previewUrl}</small></div>
      <div className="product-search-listing__footer"><span>Search engines may display different text. Your changes take effect after saving the product.</span><button className="btn primary" type="button" disabled={busy} onClick={async () => { if (await onSave()) setEditing(false); }}>{busy ? "Saving…" : "Save changes"}</button></div>
    </div> : null}
  </section>;
}
