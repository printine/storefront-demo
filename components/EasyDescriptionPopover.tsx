"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

export function EasyDescriptionPopover({ title, description }: { title: string; description: string }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape); document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return <>
    <button ref={trigger} type="button" className="easy-custom-product__help" aria-label={`${title}: description`}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const width = Math.min(280, window.innerWidth - 32);
        setPosition({ width, left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)),
          ...(window.innerHeight - rect.bottom >= 140 ? { top: rect.bottom + 8 } : { bottom: window.innerHeight - rect.top + 8 }) });
        setOpen(value => !value);
      }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.7-2.5 2.1-2.5 3.8M12 16.5h.01" strokeLinecap="round" />
      </svg>
    </button>
    {open && createPortal(<div ref={panel} id={id} role="dialog" aria-label={`${title}: description`}
      className="easy-custom-product__description-popover" style={position}>{description}</div>, document.body)}
  </>;
}
