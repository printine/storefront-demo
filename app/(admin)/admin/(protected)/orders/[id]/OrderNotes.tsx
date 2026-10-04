"use client";

import { Pencil } from "lucide-react";
import { useState } from "react";
import type { DemoOrderAdminNote } from "@/lib/server/demo-orders";

type Props = { orderId: string; initialNote: DemoOrderAdminNote };

export default function OrderNotes({ orderId, initialNote }: Props) {
  const [note, setNote] = useState(initialNote);
  const [draft, setDraft] = useState(initialNote.text);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ note: draft }),
      });
      const result = await response.json() as { note?: DemoOrderAdminNote; error?: string };
      if (!response.ok || !result.note) throw new Error(result.error || "Note could not be saved.");
      setNote(result.note); setDraft(result.note.text); setEditing(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Note could not be saved."); }
    finally { setSaving(false); }
  }

  return <div className="box order-notes">
    <div className="order-notes__head"><h3>Notes</h3>{!editing && <button type="button" className="order-notes__edit" aria-label="Edit order note" onClick={() => { setDraft(note.text); setError(""); setEditing(true); }}><Pencil size={16} aria-hidden="true" /></button>}</div>
    {editing ? <form onSubmit={save}>
      <label className="order-notes__label" htmlFor="order-admin-note">Internal order note</label>
      <textarea id="order-admin-note" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={3000} rows={5} autoFocus placeholder="Add a note for your team" />
      <div className="order-notes__actions"><span>{draft.length} / 3,000</span><button className="btn" type="button" disabled={saving} onClick={() => { setEditing(false); setError(""); }}>Cancel</button><button className="btn primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button></div>
      {error && <p className="err" role="alert">{error}</p>}
    </form> : <p className={note.text ? "order-notes__text" : "order-notes__empty"}>{note.text || "No notes yet"}</p>}
    <small className="order-notes__hint">Only store staff can see this note.</small>
  </div>;
}
