"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, CalendarClock, CheckCircle2, Eye, EyeOff, Globe, Pencil } from "lucide-react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { pagePath, pageSlug, pageVisibility, type StorePage } from "@/lib/pages";
import { ProductDescriptionEditor } from "./ProductDescriptionEditor";
import { PageDeleteDialog } from "./PagesManager";

type Draft = Pick<StorePage, "title" | "slug" | "contentHtml" | "visibility" | "publishAt" | "seoTitle" | "seoDescription">;
const blank: Draft = { title: "", slug: "", contentHtml: "", visibility: "hidden", publishAt: null, seoTitle: "", seoDescription: "" };
const draftOf = (page: StorePage): Draft => ({ title: page.title, slug: page.slug, contentHtml: page.contentHtml, visibility: page.visibility, publishAt: page.publishAt, seoTitle: page.seoTitle, seoDescription: page.seoDescription });
function localDate(timestamp: number | null) { if (!timestamp) return ""; const date = new Date(timestamp * 1000); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
export function PageEditor({ id, created = false }: { id?: string; created?: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(blank); const [saved, setSaved] = useState<StorePage | null>(null);
  const [actor, setActor] = useState<SessionUser | null>(null); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [message, setMessage] = useState(created ? "Page created. Your changes have been saved." : "");
  const [slugTouched, setSlugTouched] = useState(false); const [schedule, setSchedule] = useState(false); const [seoOpen, setSeoOpen] = useState(false);
  const [contentText, setContentText] = useState(""); const [deleting, setDeleting] = useState(false); const [deleteError, setDeleteError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<{ user: SessionUser }>("/me"), id ? adminRequest<{ page: StorePage }>(`/pages/${id}`) : Promise.resolve(null)])
      .then(([session, result]) => { if (!active) return; setActor(session.user); if (result) { setSaved(result.page); setDraft(draftOf(result.page)); setContentText(result.page.contentText); setSchedule(result.page.publishAt !== null); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load page."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ? draftOf(saved) : blank);
  const canEdit = Boolean((actor?.role === "owner" || actor?.role === "admin")) && !busy;
  useEffect(() => { if (!dirty) return; const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  function update(changes: Partial<Draft>) { setDraft((current) => ({ ...current, ...changes })); setError(""); setMessage(""); }
  async function save() {
    if (draft.visibility === "visible" && schedule && draft.publishAt === null) { setError("Choose a publication date, or turn off scheduled publishing."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const { page } = await adminRequest<{ page: StorePage }>(id ? `/pages/${id}` : "/pages", { method: id ? "PATCH" : "POST", body: JSON.stringify({ ...draft, revision: saved?.revision }) });
      setSaved(page); setDraft(draftOf(page)); setContentText(page.contentText); setMessage(`Page saved. ${pageVisibility(page) === "Visible" ? "It is now visible in your storefront." : pageVisibility(page) === "Scheduled" ? "It will become visible on the scheduled date." : "It is hidden from customers."}`);
      if (!id) router.replace(`/admin/pages/${page.id}?created=1`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save page."); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!saved) return; setBusy(true); setDeleteError("");
    try { await adminRequest(`/pages/${saved.id}`, { method: "DELETE", body: JSON.stringify({ revision: saved.revision, confirmDelete: true }) }); setDeleting(false); router.replace("/admin/pages"); }
    catch (cause) { setDeleteError(cause instanceof Error ? cause.message : "Unable to delete page."); }
    finally { setBusy(false); }
  }
  if (loading) return <div className="box menus-empty" role="status">Loading page…</div>;
  if (id && !saved) return <section><Link className="btn" href="/admin/pages">Back to pages</Link><p className="menus-alert" role="alert">{error}</p></section>;
  const status = pageVisibility(draft);
  return <section className="menus-page page-editor">
    <Link href="/admin/pages" className="menu-back" onClick={(event) => { if (dirty && !window.confirm("Discard your unsaved page changes?")) event.preventDefault(); }}><ArrowLeft size={15} /> Pages</Link>
    <div className="head"><div><div className="admin-eyebrow">CONTENT · ONLINE STORE</div><h1>{saved?.title || "Add page"}</h1></div><div className="menu-head-actions">{dirty ? <span className="menu-unsaved">Unsaved changes</span> : null}{saved ? <Link className="btn" href={`${pagePath(saved.slug)}?preview=1`} target="_blank" title={dirty ? "Preview the last saved version" : "Preview page"}><Eye size={16} /> Preview</Link> : null}{(actor?.role === "owner" || actor?.role === "admin") ? <button className="btn primary" disabled={!canEdit || !dirty || !draft.title.trim() || !draft.slug || contentText.length > 50000} onClick={save}>{busy ? "Saving…" : "Save page"}</button> : null}</div></div>
    {error ? <div className="menus-alert" role="alert">{error}</div> : null}{message ? <div className="menus-success" role="status"><CheckCircle2 size={19} />{message}</div> : null}
    <div className="editor page-editor-layout"><div className="stack">
      <section className="box page-content-box"><div className="field"><label htmlFor="page-title">Title</label><input className="input" id="page-title" placeholder="e.g. About us" maxLength={150} value={draft.title} disabled={!canEdit} onChange={(event) => update({ title: event.target.value, ...(!saved && !slugTouched ? { slug: pageSlug(event.target.value) } : {}) })} /></div>
        <div className="field"><label id="page-content-label">Content</label><div inert={!canEdit ? true : undefined}><ProductDescriptionEditor key={saved?.id || "new-page"} initialHtml={saved?.contentHtml || ""} label="Content" labelId="page-content-label" disabled={!canEdit} maxCharacters={50000} saveHint="Save the page to update your storefront." onChange={(html, text) => { setContentText(text); update({ contentHtml: html }); }} /></div></div>
      </section>
      <section className="box page-seo"><div className="page-section-heading"><h2><Globe size={18} /> Search engine listing</h2><button className="menus-icon-button" aria-label={seoOpen ? "Close search engine settings" : "Edit search engine settings"} aria-expanded={seoOpen} onClick={() => setSeoOpen(!seoOpen)}><Pencil size={16} /></button></div><div className="page-search-preview"><small>Canvas & Co.</small><span>{typeof window !== "undefined" ? window.location.origin : ""}{pagePath(draft.slug || "page-title")}</span><strong>{draft.seoTitle || draft.title || "Page title"}</strong><p>{draft.seoDescription || contentText.slice(0, 160) || "Add a description to help customers find this page in search results."}</p></div>
        {seoOpen ? <div className="page-seo-fields"><div className="field"><label htmlFor="page-seo-title">Page title</label><input className="input" id="page-seo-title" maxLength={70} disabled={!canEdit} value={draft.seoTitle} placeholder={draft.title} onChange={(event) => update({ seoTitle: event.target.value })} /><small className="menus-help">{draft.seoTitle.length} / 70 characters</small></div><div className="field"><label htmlFor="page-seo-description">Meta description</label><textarea className="input" id="page-seo-description" maxLength={320} rows={3} disabled={!canEdit} value={draft.seoDescription} placeholder="Describe this page in a sentence or two" onChange={(event) => update({ seoDescription: event.target.value })} /><small className="menus-help">{draft.seoDescription.length} / 320 characters</small></div></div> : null}
        <div className="field page-url-field"><label htmlFor="page-slug">URL handle</label><div className="page-url-input"><span>/pages/</span><input id="page-slug" className="input" maxLength={100} disabled={!canEdit} value={draft.slug} onChange={(event) => { setSlugTouched(true); update({ slug: event.target.value }); }} /></div><p className="menus-help">Menu links follow this handle when you change it. Previously shared URLs won’t redirect automatically.</p></div>
      </section>
    </div><aside className="stack">
      <section className="box page-visibility-box"><div className="page-section-heading"><h2>Visibility</h2><span className={`page-visibility ${status.toLowerCase()}`}><span />{status}</span></div>
        <label className={`page-visibility-choice ${draft.visibility === "visible" ? "selected" : ""}`}><input type="radio" name="page-visibility" checked={draft.visibility === "visible"} disabled={!canEdit} onChange={() => update({ visibility: "visible" })} /><span><strong><Eye size={16} /> Visible</strong><small>Anyone can open this page.</small></span></label>
        <label className={`page-visibility-choice ${draft.visibility === "hidden" ? "selected" : ""}`}><input type="radio" name="page-visibility" checked={draft.visibility === "hidden"} disabled={!canEdit} onChange={() => { setSchedule(false); update({ visibility: "hidden", publishAt: null }); }} /><span><strong><EyeOff size={16} /> Hidden</strong><small>Only store staff can preview it.</small></span></label>
        {draft.visibility === "visible" ? <div className="page-schedule"><label><input type="checkbox" checked={schedule} disabled={!canEdit} onChange={(event) => { setSchedule(event.target.checked); update({ publishAt: event.target.checked ? Math.floor(Date.now() / 1000) + 86400 : null }); }} /><CalendarClock size={16} /> Set publication date</label>{schedule ? <div className="field"><label htmlFor="page-publish-date">Publish on</label><input type="datetime-local" className="input" id="page-publish-date" value={localDate(draft.publishAt)} disabled={!canEdit} onChange={(event) => update({ publishAt: event.target.value ? Math.floor(new Date(event.target.value).getTime() / 1000) : null })} /><p className="menus-help">Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. A past date makes the page visible immediately.</p></div> : null}</div> : null}
      </section>
      <section className="box page-menu-help"><span className="page-help-icon"><ArrowUpRight size={20} /></span><h2>Help customers find it</h2><p>When your page is ready, add it to a menu in your storefront.</p><Link className="btn" href="/admin/menus" onClick={(event) => { if (dirty && !window.confirm("Discard your unsaved page changes?")) event.preventDefault(); }}>Manage menus <ArrowUpRight size={15} /></Link></section>
      {saved ? <section className="page-saved-info"><p>Created {new Date(saved.createdAt * 1000).toLocaleDateString()}</p><p>Last saved {new Date(saved.updatedAt * 1000).toLocaleString()}</p>{dirty ? <p>Preview shows your last saved version.</p> : null}</section> : null}
    </aside></div>
    {saved && (actor?.role === "owner" || actor?.role === "admin") ? <div className="page-editor-footer"><button className="btn menus-danger" disabled={busy || dirty} onClick={() => { setDeleteError(""); setDeleting(true); }}>Delete page</button><button className="btn primary" disabled={!canEdit || !dirty || !draft.title.trim() || !draft.slug || contentText.length > 50000} onClick={save}>{busy ? "Saving…" : "Save page"}</button></div> : null}
    {deleting ? <PageDeleteDialog count={1} busy={busy} error={deleteError} close={() => setDeleting(false)} remove={remove} /> : null}
  </section>;
}
