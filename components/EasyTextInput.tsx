"use client";

import { useRef, useState } from "react";

/** Keep typing synchronous while the renderer fits the latest text asynchronously. */
export function EasyTextInput({ id, label, value, placeholder, maxLength, onCommit }: {
  id: string; label: string; value: string; placeholder?: string; maxLength?: number;
  onCommit: (text: string) => Promise<void>;
}) {
  const [edit, setEdit] = useState({ source: value, draft: value, error: "" });
  const sequence = useRef(0);
  let current = edit;
  if (value !== edit.source) {
    // The provider commits only its latest fitting token. A changed committed
    // value is therefore authoritative, including updates to synchronized text.
    current = { ...edit, source: value, draft: value, error: "" };
    setEdit(current);
  }
  async function commit(text: string) {
    const token = ++sequence.current;
    const source = current.source;
    setEdit(previous => ({ ...previous, draft: text, error: "" }));
    try {
      await onCommit(text);
    } catch (cause) {
      if (token === sequence.current) setEdit(previous => previous.source !== source ? previous : { ...previous,
        error: cause instanceof Error ? cause.message : "Could not update this text." });
    }
  }
  return <>
    <textarea id={id} rows={2} value={current.draft} placeholder={placeholder} aria-label={label}
      maxLength={maxLength} aria-invalid={Boolean(current.error)} aria-describedby={current.error ? `${id}-error` : undefined}
      onChange={event => { void commit(event.target.value); }} />
    {current.error ? <p className="err" role="alert" id={`${id}-error`}>{current.error}{" "}
      <button type="button" onClick={() => { void commit(current.draft); }}>Retry text update</button>
    </p> : null}
  </>;
}
