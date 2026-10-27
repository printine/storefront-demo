"use client";
import { useEffect, useRef } from "react";
type Props = { title: string; busy: boolean; error: string; onCancel: () => void; onConfirm: () => void };
export function RemoveCartItemDialog({ title, busy, error, onCancel, onConfirm }: Props) {
  const dialog = useRef<HTMLDivElement>(null), cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cancel.current?.focus();
    return () => { document.body.style.overflow = overflow; if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  useEffect(() => { if (busy) dialog.current?.focus(); }, [busy]);
  return <div className="cart-remove-backdrop"><div className="cart-remove-dialog" ref={dialog} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="cart-remove-title" aria-describedby="cart-remove-description" onKeyDown={event => {
    if (event.key === "Escape" && !busy) onCancel();
    if (event.key === "Tab") { const controls = dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"); if (!controls?.length) { event.preventDefault(); return; }
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }}>
    <span className="ey">YOUR BAG</span><h2 id="cart-remove-title">Remove this item?</h2>
    <p className="cart-remove-product">{title}</p><p id="cart-remove-description">This removes the item from your bag. It does not delete saved designs.</p>
    {error ? <p className="err" role="alert">{error}</p> : null}
    <div className="cart-remove-actions"><button ref={cancel} type="button" className="btn" disabled={busy} onClick={onCancel}>Keep item</button><button type="button" className="btn dark" disabled={busy} onClick={onConfirm}>{busy ? "Removing…" : "Remove item"}</button></div>
  </div></div>;
}
