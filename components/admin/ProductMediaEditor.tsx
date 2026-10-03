"use client";

import { useEffect, useRef, useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";

type LibraryImage = { id: string; name: string; mimeType: string; createdAt: number; url: string };
type LibraryResponse = { images: LibraryImage[]; total: number; page: number; pageSize: number };
type Props = {
  title: string;
  imageIds: string[];
  sourceImage: string | null;
  sourceImageHidden: boolean;
  busy: boolean;
  onImagesChange: (ids: string[]) => void;
  onSourceImageHiddenChange: (hidden: boolean) => void;
  onUpload: (files: File[]) => Promise<void>;
};

const sourceKey = "__printine_source__";

export function ProductMediaEditor({ title, imageIds, sourceImage, sourceImageHidden, busy, onImagesChange, onSourceImageHiddenChange, onUpload }: Props) {
  const uploadInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryImages, setLibraryImages] = useState<LibraryImage[]>([]);
  const [librarySelected, setLibrarySelected] = useState<string[]>([]);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const sourceVisible = Boolean(sourceImage && !sourceImageHidden && imageIds.length === 0);
  const visibleIds = sourceVisible ? [sourceKey] : imageIds;
  const selectedVisible = selected.filter((id) => visibleIds.includes(id));
  const spaceLeft = 12 - imageIds.length;

  useEffect(() => {
    if (!libraryOpen) return;
    let active = true;
    const params = new URLSearchParams({ q: searchQuery, page: String(page), sort });
    adminRequest<LibraryResponse>(`/catalog-images?${params}`)
      .then((result) => { if (active) { setLibraryImages(result.images); setTotal(result.total); setLibraryError(""); } })
      .catch((cause) => { if (active) setLibraryError(cause instanceof Error ? cause.message : "Could not load images."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [libraryOpen, searchQuery, sort, page]);

  function openLibrary() {
    if (spaceLeft <= 0 || busy) return;
    setLibrarySelected([]);
    setLibraryQuery("");
    setSearchQuery("");
    setPage(1);
    setLibraryError("");
    setLoading(true);
    setLibraryOpen(true);
  }

  function toggleSelected(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function removeSelected() {
    if (selectedVisible.includes(sourceKey)) onSourceImageHiddenChange(true);
    if (selectedVisible.some((id) => id !== sourceKey)) onImagesChange(imageIds.filter((id) => !selectedVisible.includes(id)));
    setSelected([]);
  }

  function upload(files: File[]) {
    if (!files.length) return;
    setSelected([]);
    setLibraryOpen(false);
    setLibrarySelected([]);
    void onUpload(files);
  }

  function addExisting() {
    const chosen = librarySelected.filter((id) => !imageIds.includes(id));
    if (!chosen.length || chosen.length > spaceLeft) return;
    onImagesChange([...imageIds, ...chosen]);
    setSelected([]);
    setLibraryOpen(false);
    setLibrarySelected([]);
  }

  return <section className="box product-media-editor" onDragOver={(event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); }} onDrop={(event) => { if (event.dataTransfer?.files.length) { event.preventDefault(); if (!busy) upload(Array.from(event.dataTransfer.files)); } }}>
    <input ref={uploadInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden disabled={busy || spaceLeft <= 0} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; upload(files); }} />
    <div className="product-media-head"><h3>Media</h3><span className="muted">{imageIds.length} / 12 uploaded images</span></div>
    {selectedVisible.length ? <div className="product-media-selection-bar"><label><input type="checkbox" aria-label="Select all media" checked={selectedVisible.length === visibleIds.length} onChange={(event) => setSelected(event.target.checked ? visibleIds : [])} /><b>{selectedVisible.length} selected</b></label><button type="button" disabled={busy} onClick={removeSelected}>Remove selected</button></div> : null}
    {visibleIds.length ? <div className="product-media-grid">
      {visibleIds.map((id, index) => <div className={`product-media-card${index === 0 ? " is-cover" : ""}${selectedVisible.includes(id) ? " is-selected" : ""}`} key={id}>
        <img src={id === sourceKey ? sourceImage! : `/api/store/catalog-images/${id}`} alt={id === sourceKey ? "Printine source image" : `${title || "Product"} image ${index + 1}`} />
        <label className="product-media-card__select"><input type="checkbox" aria-label={id === sourceKey ? "Select Printine source image" : `Select image ${index + 1}`} checked={selectedVisible.includes(id)} onChange={() => toggleSelected(id)} /></label>
        <div className="product-media-card__footer"><span>{id === sourceKey ? "Printine source image" : index === 0 ? "Cover image" : `Image ${index + 1}`}</span>{id !== sourceKey && index > 0 ? <button type="button" disabled={busy} onClick={() => onImagesChange([id, ...imageIds.filter((item) => item !== id)])}>Set as cover</button> : null}</div>
      </div>)}
      {spaceLeft > 0 ? <button className="product-media-add-tile" type="button" disabled={busy} onClick={openLibrary}><span aria-hidden="true">＋</span><span>Add media</span></button> : null}
    </div> : <div className="product-media-empty"><div className="product-media-empty__actions"><button className="btn" type="button" disabled={busy} onClick={() => uploadInput.current?.click()}>Upload new</button><button type="button" onClick={openLibrary} disabled={busy}>Select existing</button></div><p>JPEG, PNG or WebP · up to 3 MB each. You can also drop images here.</p></div>}
    {sourceImage && sourceImageHidden && !imageIds.length ? <button className="product-media-restore" type="button" onClick={() => onSourceImageHiddenChange(false)}>Restore Printine source image</button> : null}
    {visibleIds.length ? <p className="muted product-media-help">Select images to remove them, or add more media. The first uploaded image is the storefront cover. Save the product to apply changes.</p> : null}
    {libraryOpen ? <div className="product-media-library-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setLibraryOpen(false); }}><div className="product-media-library" role="dialog" aria-modal="true" aria-labelledby="product-media-library-title" onKeyDown={(event) => { if (event.key === "Escape") setLibraryOpen(false); }}>
      <header><h2 id="product-media-library-title">Select media</h2><button type="button" aria-label="Close media library" onClick={() => setLibraryOpen(false)}>×</button></header>
      <div className="product-media-library__toolbar"><form onSubmit={(event) => { event.preventDefault(); const next = libraryQuery.trim(); if (next !== searchQuery || page !== 1) { setLoading(true); setPage(1); setSearchQuery(next); } }}><input className="input" type="search" aria-label="Search media by file name or ID" placeholder="Search file name or image ID" value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} /><button className="btn" type="submit">Search</button></form><select aria-label="Sort media" value={sort} onChange={(event) => { setSort(event.target.value as "newest" | "oldest"); setPage(1); setLoading(true); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select><button className="btn" type="button" disabled={busy} onClick={() => uploadInput.current?.click()}>Upload new</button></div>
      {libraryError ? <p className="err" role="alert">{libraryError}</p> : null}
      <div className="product-media-library__body">{loading ? <p className="muted">Loading images…</p> : libraryImages.length ? <div className="product-media-library__grid">{libraryImages.map((image) => { const alreadyAdded = imageIds.includes(image.id); const checked = alreadyAdded || librarySelected.includes(image.id); return <label className={`product-media-library__item${checked ? " is-selected" : ""}`} key={image.id}><input type="checkbox" aria-label={`Select ${image.name}`} checked={checked} disabled={alreadyAdded} onChange={() => setLibrarySelected((current) => current.includes(image.id) ? current.filter((id) => id !== image.id) : [...current, image.id])} /><img src={image.url} alt="" /><span title={image.name}>{image.name}</span>{alreadyAdded ? <small>Already added</small> : null}</label>; })}</div> : <p className="muted">No saved images found. Upload a new one to get started.</p>}</div>
      <footer><div><span>{total} saved images · {librarySelected.length} selected</span><div className="product-media-library__pages"><button className="btn" type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); setLoading(true); }}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(total / 48))}</span><button className="btn" type="button" disabled={page * 48 >= total} onClick={() => { setPage(page + 1); setLoading(true); }}>Next</button></div></div><div><button className="btn" type="button" onClick={() => setLibraryOpen(false)}>Cancel</button><button className="btn primary" type="button" disabled={!librarySelected.length || librarySelected.length > spaceLeft} onClick={addExisting}>{librarySelected.length ? `Add ${librarySelected.length} image${librarySelected.length === 1 ? "" : "s"}` : "Add selected"}</button></div></footer>
      {librarySelected.length > spaceLeft ? <p className="err product-media-library__limit" role="alert">This product can have up to 12 uploaded images.</p> : null}
    </div></div> : null}
  </section>;
}
