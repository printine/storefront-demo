"use client";

import Link from "next/link";
import { ArrowDown, ArrowLeft, ArrowUp, LoaderCircle, Palette, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { MAX_EDITOR_COLORS, normalizeEditorColor, parseEditorColorConfig, type EditorColor, type EditorColorConfig } from "@/lib/editor-colors";

export function EditorColorSettings() {
  const [draft, setDraft] = useState<EditorColorConfig | null>(null);
  const [saved, setSaved] = useState<EditorColorConfig | null>(null);
  const [actor, setActor] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const canEdit = actor?.role === "owner" || actor?.role === "admin";
  const dirty = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));

  useEffect(() => {
    let active = true;
    Promise.all([adminRequest<EditorColorConfig>("/settings/editor-colors"), adminRequest<{ user: SessionUser }>("/me")])
      .then(([config, session]) => { if (active) { setDraft(config); setSaved(config); setActor(session.user); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Unable to load colors."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function change(colors: EditorColor[]) {
    if (!draft || busy || !canEdit) return;
    setDraft({ ...draft, colors }); setMessage(""); setError("");
  }
  function update(index: number, patch: Partial<EditorColor>) {
    if (draft) change(draft.colors.map((color, i) => i === index ? { ...color, ...patch } : color));
  }
  function add() {
    if (!draft || draft.colors.length >= MAX_EDITOR_COLORS) return;
    let candidate = 0;
    const used = new Set(draft.colors.map(color => normalizeEditorColor(color.hex)));
    while (used.has("#" + candidate.toString(16).padStart(6, "0").toUpperCase())) candidate++;
    change([...draft.colors, { name: "", hex: "#" + candidate.toString(16).padStart(6, "0").toUpperCase() }]);
  }
  function move(index: number, offset: number) {
    if (!draft) return;
    const colors = [...draft.colors];
    [colors[index], colors[index + offset]] = [colors[index + offset], colors[index]];
    change(colors);
  }
  async function save() {
    if (!draft || !canEdit || busy || !dirty) return;
    const config = parseEditorColorConfig(draft);
    if (!config) { setError("Check HEX values and remove duplicate colors. Names can contain up to 40 characters."); return; }
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<EditorColorConfig>("/settings/editor-colors", { method: "PUT", body: JSON.stringify(config) });
      setDraft(result); setSaved(result); setMessage("Colors saved. Newly opened editors will load this palette.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save colors."); }
    finally { setBusy(false); }
  }
  async function reload() {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const [config, session] = await Promise.all([adminRequest<EditorColorConfig>("/settings/editor-colors"), adminRequest<{ user: SessionUser }>("/me")]);
      setDraft(config); setSaved(config); setActor(session.user);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to reload colors."); }
    finally { setBusy(false); }
  }

  return <section className="editor-colors-page">
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    <div className="head"><div><div className="admin-eyebrow">SETTINGS · EDITOR</div><h1>Editor colors</h1><p className="muted">A shared color palette for your product editor.</p></div>
      <div className="editor-colors-actions">{canEdit ? <button className="btn primary" disabled={!dirty || busy} onClick={save} aria-busy={busy}>{busy ? <LoaderCircle size={16} className="editor-colors-spinner" /> : null}{busy ? "Saving…" : "Save colors"}</button> : null}</div></div>
    {error ? <p className="taxonomy-alert" role="alert">{error}</p> : null}
    {message ? <p className="taxonomy-success" role="status">{message}</p> : null}
    {loading ? <div className="box editor-colors-empty">Loading palette…</div> : null}
    {!loading && !draft ? <button className="btn" disabled={busy} onClick={reload}>Retry loading</button> : null}
    {draft ? <div className="editor-colors-layout"><div className="box editor-colors-card">
      <div className="editor-colors-heading"><div><h2>Preset palette <span>{draft.colors.length} / {MAX_EDITOR_COLORS}</span></h2><p className="muted">Add colors and arrange them in the order customers will see.</p></div>{canEdit ? <button className="btn" disabled={busy || draft.colors.length >= MAX_EDITOR_COLORS} onClick={add}><Plus size={15} />Add color</button> : null}</div>
      {!canEdit ? <p className="muted">Owner or admin access is required to change the palette.</p> : null}
      {draft.colors.length === 0 ? <div className="editor-colors-empty"><Palette size={32} /><h3>No preset colors yet</h3><p>Add your brand colors or leave this palette empty to use only the custom color picker.</p>{canEdit ? <button className="btn" disabled={busy} onClick={add}><Plus size={15} />Add your first color</button> : null}</div> : <div className="editor-colors-list">{draft.colors.map((color, index) => {
        const hex = normalizeEditorColor(color.hex);
        return <div className="editor-color-row" key={index}>
          <span className="editor-color-number">{String(index + 1).padStart(2, "0")}</span>
          <input className="editor-color-picker" type="color" value={hex || "#000000"} disabled={!canEdit || busy} aria-label={`Pick color ${index + 1}`} onChange={event => update(index, { hex: event.target.value.toUpperCase() })} />
          <div className="field editor-color-name"><label htmlFor={`color-name-${index}`}>Name <span className="muted">(optional)</span></label><input className="input" id={`color-name-${index}`} maxLength={40} placeholder="e.g. Forest green" value={color.name} disabled={!canEdit || busy} onChange={event => update(index, { name: event.target.value })} /></div>
          <div className="field editor-color-hex"><label htmlFor={`color-hex-${index}`}>HEX</label><input className="input" id={`color-hex-${index}`} maxLength={7} value={color.hex} aria-invalid={!hex} disabled={!canEdit || busy} spellCheck={false} onChange={event => update(index, { hex: event.target.value })} onBlur={() => { if (hex) update(index, { hex }); }} /></div>
          {canEdit ? <div className="editor-color-tools"><button className="btn" disabled={busy || index === 0} aria-label={`Move color ${index + 1} up`} onClick={() => move(index, -1)}><ArrowUp size={15} /></button><button className="btn" disabled={busy || index === draft.colors.length - 1} aria-label={`Move color ${index + 1} down`} onClick={() => move(index, 1)}><ArrowDown size={15} /></button><button className="btn editor-color-delete" disabled={busy} aria-label={`Remove color ${index + 1}`} onClick={() => change(draft.colors.filter((_, i) => i !== index))}><Trash2 size={15} /></button></div> : null}
        </div>;
      })}</div>}
      <div className="editor-colors-footer"><span className="muted">{dirty ? "Unsaved changes" : "All changes saved"}</span><div className="editor-colors-actions"><button className="btn" disabled={busy} onClick={reload}>{dirty ? "Discard & reload" : "Reload saved palette"}</button>{canEdit ? <button className="btn primary" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save colors"}</button> : null}</div></div>
    </div><aside className="box editor-colors-preview"><span className="editor-colors-preview-icon"><Palette size={23} /></span><h2>Palette preview</h2><p className="muted">A quick look at the colors in your current draft.</p><div className="editor-color-swatches">{draft.colors.map((color, index) => <span key={index} title={color.name ? `${color.name} · ${color.hex}` : color.hex} aria-label={color.name || color.hex} style={{ backgroundColor: normalizeEditorColor(color.hex) || "transparent" }} />)}</div><p className="editor-colors-preview-note">Save to publish your palette. Customers will see the new colors when they open the editor again.</p><p className="muted">An empty palette keeps the custom color picker available.</p></aside></div> : null}
  </section>;
}
