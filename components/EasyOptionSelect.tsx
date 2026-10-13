"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

export type EasyPreviewFont = { family: string; path?: string; weight: number; style: string };
type Option = { value: string; label: string; font?: EasyPreviewFont };
const fontLoads = new Map<string, Promise<unknown>>();
export function easyPreviewFont(object: Record<string, unknown>): EasyPreviewFont {
  const style = String(object.fontStyle || "normal").toLowerCase();
  return { family: String(object.fontFamily || "sans-serif"), path: typeof object.fontPath === "string" ? object.fontPath : undefined,
    weight: Number(object.fontWeight) || 400, style: ["normal", "italic", "oblique"].includes(style) ? style : "normal" };
}
function fontStyle(font?: EasyPreviewFont): CSSProperties | undefined {
  return font ? { fontFamily: `${JSON.stringify(font.family)}, sans-serif`, fontWeight: font.weight, fontStyle: font.style } : undefined;
}
function loadFont(font?: EasyPreviewFont) {
  if (!font?.path || typeof FontFace === "undefined") return;
  const key = JSON.stringify(font);
  if (fontLoads.has(key)) return;
  const face = new FontFace(font.family, `url(${JSON.stringify(font.path)})`, { weight: String(font.weight), style: font.style });
  fontLoads.set(key, face.load().then(loaded => { document.fonts.add(loaded); }).catch(() => { fontLoads.delete(key); }));
}

/** Styled single-choice control with real font previews and keyboard navigation. */
export function EasyOptionSelect({ id, label, value, options, fallback, font, onChange }: {
  id: string; label: string; value: string; options: Option[]; fallback?: string; font?: EasyPreviewFont; onChange: (value: string) => void;
}) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [active, setActive] = useState(0);
  const [position, setPosition] = useState<CSSProperties>({});
  const selected = options.find(option => option.value === value);
  useEffect(() => {
    loadFont(selected?.font ?? font);
    if (open) options.forEach(option => loadFont(option.font ?? font));
  }, [open, options, selected, font]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const outside = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside); document.addEventListener("focusin", outside);
    // Scrolling the options is allowed; moving the page closes its anchored menu.
    const scroll = (event: Event) => { if (event.target !== panel.current) close(); };
    document.addEventListener("scroll", scroll, true); window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside);
      document.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", close);
    };
  }, [open]);
  useEffect(() => { if (open) panel.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [open, active]);
  function expand() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(rect.width, window.innerWidth - 32);
    const below = window.innerHeight - rect.bottom - 16, above = rect.top - 16;
    const down = below >= Math.min(220, above);
    setPosition({ width, left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)),
      maxHeight: Math.max(44, Math.min(260, down ? below : above)),
      ...(down ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }) });
    setActive(Math.max(0, options.findIndex(option => option.value === value))); setOpen(true);
  }
  function choose(index: number) {
    const option = options[index]; if (option) onChange(option.value);
    setOpen(false); trigger.current?.focus();
  }
  function keys(event: KeyboardEvent) {
    if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
    else if (event.key === "Tab") setOpen(false);
    else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      setActive(index => event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 :
        (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(active); }
  }
  return <div className="easy-custom-product__choice">
    <button id={id} ref={trigger} type="button" className="easy-custom-product__select" aria-label={label}
      aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      onClick={() => open ? setOpen(false) : expand()} onKeyDown={event => {
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) { event.preventDefault(); expand(); }
      }}>
      <span style={fontStyle(selected?.font ?? font)}>{selected?.label ?? fallback ?? value}</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && createPortal(<div ref={panel} id={listId} role="listbox" aria-label={label} tabIndex={-1}
      aria-activedescendant={`${listId}-${active}`} className="easy-custom-product__choices" style={position} onKeyDown={keys}>
      {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} data-index={index} role="option"
        aria-selected={option.value === value} className={index === active ? "is-active" : undefined}
        style={fontStyle(option.font ?? font)} onPointerMove={() => setActive(index)} onClick={() => choose(index)}>
        <span>{option.label}</span>{option.value === value ? <span aria-hidden="true">✓</span> : null}
      </div>)}
    </div>, document.body)}
  </div>;
}
