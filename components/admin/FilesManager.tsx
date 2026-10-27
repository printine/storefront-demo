"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, Download, FileText, Files, Film, Search, Trash2, Upload, X } from "lucide-react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { FILE_ACCEPT, fileSize, MAX_FILE_BYTES, type ContentFile, type FilesResult } from "@/lib/files";

const date = (timestamp: number) => new Date(timestamp * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const message = (cause: unknown) => cause instanceof Error ? cause.message : "Something went wrong. Try again.";
const format = (file: ContentFile) => (file.mimeType === "text/plain" ? "TXT" : file.mimeType.split("/")[1].replace("jpeg", "jpg").toUpperCase());

export function FilesManager() {
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [result, setResult] = useState<FilesResult | null>(null);
  const [query, setQuery] = useState(""); const [search, setSearch] = useState("");
  const [kind, setKind] = useState(""); const [sort, setSort] = useState("newest"); const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0); const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]); const [detail, setDetail] = useState<ContentFile | null>(null);
  const [deleting, setDeleting] = useState(false); const [busy, setBusy] = useState(false); const [uploading, setUploading] = useState("");
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [dragging, setDragging] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null); const allInput = useRef<HTMLInputElement>(null); const dragDepth = useRef(0);
  const canEdit = Boolean((actor?.role === "owner" || actor?.role === "admin"));
  useEffect(() => { adminRequest<{ user: SessionUser }>("/me").then((data) => setActor(data.user)).catch((cause) => setError(message(cause))); }, []);
  useEffect(() => { const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    adminRequest<FilesResult>(`/files?${new URLSearchParams({ q: search, kind, sort, page: String(page) })}`, { signal: controller.signal })
      .then((data) => { if (active) { setResult(data); setSelected([]); setLoading(false); } })
      .catch((cause) => { if (active) { setError(message(cause)); setLoading(false); } });
    return () => { active = false; controller.abort(); };
  }, [search, kind, sort, page, refresh]);
  useEffect(() => { if (allInput.current) allInput.current.indeterminate = selected.length > 0 && selected.length < (result?.files.length ?? 0); }, [selected, result]);
  const selection = result?.files.filter((file) => selected.includes(file.id)) ?? [];
  const inUse = selection.some((file) => file.usedIn.length > 0);
  function reload() { setLoading(true); setRefresh((value) => value + 1); }
  async function copyLink(file: ContentFile) {
    try { await navigator.clipboard.writeText(new URL(file.url, window.location.origin).href); setNotice("File link copied."); return true; }
    catch { setError("Unable to copy the link. Open the file details and copy its URL."); return false; }
  }
  async function upload(files: File[]) {
    if (!canEdit || busy || !files.length) return;
    if (files.length > 20) { setError("Upload up to 20 files at a time."); return; }
    setBusy(true); setError(""); setNotice("");
    let count = 0; const failures: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setUploading(`Uploading ${index + 1} of ${files.length}…`);
        try {
          if (file.size > MAX_FILE_BYTES) throw new Error("Files must be 20 MB or smaller.");
          const form = new FormData(); form.append("file", file);
          const response = await fetch("/api/admin/files", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body: form });
          const data = await response.json() as { error?: string };
          if (!response.ok) throw new Error(data.error || "Upload failed.");
          count++;
        } catch (cause) { failures.push(`${file.name}: ${message(cause)}`); }
      }
      if (count) { setNotice(`${count} ${count === 1 ? "file" : "files"} uploaded.`); setPage(1); setQuery(""); setSearch(""); setKind(""); reload(); }
      if (failures.length) setError(failures.join("\n"));
    } finally { setBusy(false); setUploading(""); if (uploadInput.current) uploadInput.current.value = ""; }
  }
  async function remove() {
    setBusy(true); setError("");
    try { await adminRequest("/files", { method: "DELETE", body: JSON.stringify({ files: selection.map(({ id, revision }) => ({ id, revision })) }) }); setDeleting(false); setNotice(`${selection.length} ${selection.length === 1 ? "file" : "files"} deleted.`); reload(); }
    catch (cause) { setError(message(cause)); setDeleting(false); reload(); }
    finally { setBusy(false); }
  }
  return <section className={`files-page${dragging ? " is-dragging" : ""}`}
    onDragEnter={(event) => { if (canEdit && event.dataTransfer.types.includes("Files")) { event.preventDefault(); dragDepth.current++; setDragging(true); } }}
    onDragOver={(event) => { if (canEdit && event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDragLeave={(event) => { if (event.dataTransfer.types.includes("Files")) { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); } }}
    onDrop={(event) => { if (canEdit) { event.preventDefault(); dragDepth.current = 0; setDragging(false); void upload(Array.from(event.dataTransfer.files)); } }}>
    <div className="head"><div><div className="admin-eyebrow">CONTENT · MEDIA LIBRARY</div><h1>Files</h1><p className="muted">One place for your store images, videos, and downloads.</p></div>{canEdit ? <button className="btn primary" disabled={busy} onClick={() => uploadInput.current?.click()}><Upload size={16} />{uploading || "Upload files"}</button> : null}</div>
    <input ref={uploadInput} className="menus-sr-only" type="file" accept={FILE_ACCEPT} multiple tabIndex={-1} aria-label="Choose files to upload" onChange={(event) => void upload(Array.from(event.target.files ?? []))} />
    {error ? <div className="files-alert is-error" role="alert"><FileText size={18} /><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError("")}><X size={16} /></button></div> : null}
    {notice ? <div className="files-alert is-success" role="status"><CheckCircle2 size={18} /><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div> : null}
    <div className="box files-library" aria-busy={loading || busy}>
      <div className="files-library-head"><div><Files size={18} /><strong>All files</strong><span>{result?.total ?? "—"}</span></div><small>Images uploaded to products appear here too.</small></div>
      <div className="files-tools"><label className="files-search"><Search size={16} /><input type="search" placeholder="Search file names or alt text…" aria-label="Search files" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <select className="input" aria-label="Filter file type" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); setLoading(true); }}><option value="">All file types</option><option value="image">Images</option><option value="video">Videos</option><option value="file">Documents & downloads</option></select>
        <select className="input" aria-label="Sort files" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); setLoading(true); }}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">File name A–Z</option></select>
      </div>
      {selected.length ? <div className="files-bulk"><strong>{selected.length} selected</strong><button className="btn" onClick={() => setSelected([])}>Clear selection</button>{canEdit ? <button className="btn files-delete" disabled={busy || inUse} onClick={() => setDeleting(true)}><Trash2 size={15} /> Delete files</button> : null}{inUse ? <span>Files in use cannot be deleted.</span> : null}</div> : null}
      {!result && loading ? <div className="files-empty" role="status">Loading files…</div> : result?.files.length ? <>
        <div className="files-table-wrap"><table className="files-table"><thead><tr><th className="files-select-col"><input ref={allInput} type="checkbox" aria-label="Select all files on this page" checked={selected.length === result.files.length} disabled={busy || loading} onChange={(event) => setSelected(event.target.checked ? result.files.map((file) => file.id) : [])} /></th><th>File name</th><th>Type / size</th><th>Used in</th><th>Added</th><th><span className="menus-sr-only">File actions</span></th></tr></thead>
          <tbody>{result.files.map((file) => <tr key={file.id} className={selected.includes(file.id) ? "is-selected" : ""}>
            <td><input type="checkbox" aria-label={`Select ${file.name}`} checked={selected.includes(file.id)} disabled={busy || loading} onChange={(event) => setSelected((current) => event.target.checked ? [...current, file.id] : current.filter((id) => id !== file.id))} /></td>
            <td><button className="files-name" aria-label={`View ${file.name}`} onClick={() => setDetail(file)}><FileThumbnail file={file} /><span><strong>{file.name}</strong><small>{file.kind === "image" ? file.altText || "No alt text" : file.kind === "video" ? "Store video" : "Public download"}</small></span></button></td>
            <td><span className="files-format">{format(file)}</span><small>{fileSize(file.size)}</small></td>
            <td>{file.usedIn.length ? <button className="files-usage" onClick={() => setDetail(file)}>{file.usedIn[0].title}{file.usedIn.length > 1 ? <small>+{file.usedIn.length - 1} more</small> : null}</button> : <span className="files-unused">Not used</span>}</td>
            <td className="files-date">{date(file.createdAt)}</td><td><button className="menus-icon-button" aria-label={`Copy link for ${file.name}`} title="Copy link" onClick={() => void copyLink(file)}><Copy size={16} /></button></td>
          </tr>)}</tbody></table></div>
        <div className="files-pagination"><span>{loading ? "Loading…" : `${(result.page - 1) * result.pageSize + 1}–${Math.min(result.page * result.pageSize, result.total)} of ${result.total} files`}</span><div><button className="btn" disabled={loading || result.page <= 1} onClick={() => { setPage(result.page - 1); setLoading(true); }}>Previous</button><button className="btn" disabled={loading || result.page * result.pageSize >= result.total} onClick={() => { setPage(result.page + 1); setLoading(true); }}>Next</button></div></div>
      </> : <div className="files-empty"><div className="files-empty-icon"><Files size={30} /></div><h2>{search || kind ? "No matching files" : "Build your store's library"}</h2><p>{search || kind ? "Try another search or file type." : "Upload images for your products, videos, or files to share with customers."}</p>{canEdit && !search && !kind ? <button className="btn" disabled={busy} onClick={() => uploadInput.current?.click()}><Upload size={16} /> Upload files</button> : null}</div>}
    </div>
    <div className="files-upload-hint"><Upload size={16} /><p>Drag files onto this page to upload.<br /><small>JPEG, PNG, WebP up to 3 MB · MP4, WebM, PDF, CSV, TXT, ZIP up to 20 MB. File links are public and stay the same when renamed.</small></p></div>
    {dragging ? <div className="files-drop-overlay" aria-hidden="true"><Upload size={36} /><strong>Drop files to upload</strong></div> : null}
    {detail ? <FileDetails key={detail.id} file={detail} canEdit={canEdit} onClose={() => setDetail(null)} onCopy={copyLink} onSaved={(file) => { setDetail(file); setNotice("File details saved."); reload(); }} /> : null}
    {deleting ? <DeleteDialog files={selection} busy={busy} onClose={() => { if (!busy) setDeleting(false); }} onDelete={remove} /> : null}
  </section>;
}

function FileThumbnail({ file }: { file: ContentFile }) {
  return <span className={`files-thumbnail is-${file.kind}`}>{file.kind === "image" ? <img src={file.url} alt="" loading="lazy" /> : file.kind === "video" ? <Film size={23} /> : <FileText size={23} />}</span>;
}
function FileDetails({ file, canEdit, onClose, onSaved, onCopy }: { file: ContentFile; canEdit: boolean; onClose: () => void; onSaved: (file: ContentFile) => void; onCopy: (file: ContentFile) => Promise<boolean> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(file.name); const [altText, setAltText] = useState(file.altText);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [copied, setCopied] = useState(false);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  const dirty = name !== file.name || altText !== file.altText;
  async function save() {
    setBusy(true); setError("");
    try { const data = await adminRequest<{ file: ContentFile }>(`/files/${file.id}`, { method: "PATCH", body: JSON.stringify({ name, altText, revision: file.revision }) }); setName(data.file.name); setAltText(data.file.altText); onSaved(data.file); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="file-details" aria-labelledby="file-details-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <header><div><h2 id="file-details-title">File details</h2><p>{format(file)} · {fileSize(file.size)}</p></div><button className="menus-icon-button" type="button" aria-label="Close file details" disabled={busy} onClick={onClose}><X size={20} /></button></header>
      <div className="file-details-body"><div className="file-preview">{file.kind === "image" ? <img src={file.url} alt={altText || file.name} /> : file.kind === "video" ? <video src={file.url} controls preload="metadata" aria-label={file.name} /> : <div><FileText size={52} /><strong>{file.name}</strong><a className="btn" href={`${file.url}?download=1`}><Download size={16} /> Download file</a></div>}</div>
        <div className="file-details-fields">{error ? <p className="files-alert is-error" role="alert">{error}</p> : null}
          <label className="field"><span>File name</span><input className="input" value={name} maxLength={180} required readOnly={!canEdit} disabled={busy} onChange={(event) => setName(event.target.value)} /><small>Renaming keeps the file link unchanged.</small></label>
          {file.kind === "image" ? <label className="field"><span>Alt text</span><textarea className="input" rows={3} maxLength={512} value={altText} placeholder="Describe this image for customers using screen readers." readOnly={!canEdit} disabled={busy} onChange={(event) => setAltText(event.target.value)} /><small>A short description helps make your store accessible.</small></label> : null}
          <label className="field"><span>File URL</span><input className="input file-url" readOnly value={typeof window === "undefined" ? file.url : new URL(file.url, window.location.origin).href} onFocus={(event) => event.target.select()} /></label>
          <div className="file-detail-actions"><button className="btn" type="button" onClick={async () => setCopied(await onCopy(file))}><Copy size={15} />{copied ? "Copied" : "Copy link"}</button><a className="btn" href={`${file.url}?download=1`}><Download size={15} />Download</a></div>
          <div className="file-used-in"><h3>Used in <span>{file.usedIn.length}</span></h3>{file.usedIn.length ? <ul>{file.usedIn.map((usage) => <li key={`${usage.kind}-${usage.href}`}><Link href={usage.href}>{usage.title} <span>↗</span></Link><small>{usage.kind}</small></li>)}</ul> : <p>Not used by a product, menu, or order.</p>}</div>
          <small className="file-added">Added {date(file.createdAt)}</small>
        </div></div>
      <footer><span>{dirty ? "Unsaved changes" : ""}</span><button className="btn" type="button" disabled={busy} onClick={onClose}>Close</button>{canEdit ? <button className="btn primary" type="submit" disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button> : null}</footer>
    </form>
  </dialog>;
}
function DeleteDialog({ files, busy, onClose, onDelete }: { files: ContentFile[]; busy: boolean; onClose: () => void; onDelete: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  return <dialog ref={dialog} className="menu-dialog files-delete-dialog" aria-labelledby="delete-files-title" onCancel={(event) => { event.preventDefault(); onClose(); }}><div className="menu-dialog-head"><h2 id="delete-files-title">Delete {files.length === 1 ? "file" : `${files.length} files`}?</h2><button className="menus-icon-button" aria-label="Close delete dialog" disabled={busy} onClick={onClose}><X size={18} /></button></div><div className="menu-dialog-body"><p>These files will be permanently deleted. Existing copies of their public links will stop working.</p><ul className="files-delete-list">{files.map((file) => <li key={file.id}>{file.name}</li>)}</ul></div><div className="menu-dialog-actions"><button className="btn" disabled={busy} onClick={onClose}>Cancel</button><button className="btn files-delete-confirm" disabled={busy} onClick={() => void onDelete()}>{busy ? "Deleting…" : "Delete files"}</button></div></dialog>;
}
