"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { addToCart } from "@/lib/store";

type Variant = { id: string; title: string; priceCents: number };

function animateAddToBag(button: HTMLButtonElement | null) {
  const badge = document.querySelector<HTMLElement>("[data-cart-count]");
  if (!button || !badge || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const start = button.getBoundingClientRect();
  const end = badge.getBoundingClientRect();
  const originX = start.left + start.width / 2;
  const originY = start.top + start.height / 2;
  const deltaX = end.left + end.width / 2 - originX;
  const deltaY = end.top + end.height / 2 - originY;
  const dot = document.createElement("span");
  dot.className = "cart-fly-dot";
  dot.setAttribute("aria-hidden", "true");
  dot.style.left = `${originX - 9}px`;
  dot.style.top = `${originY - 9}px`;
  document.body.append(dot);

  const flight = dot.animate([
    { transform: "translate3d(0, 0, 0) scale(.7)", opacity: 1 },
    { transform: `translate3d(${deltaX * .48}px, ${deltaY * .48 - 70}px, 0) scale(1.25)`, opacity: 1, offset: .48 },
    { transform: `translate3d(${deltaX}px, ${deltaY}px, 0) scale(.35)`, opacity: .65 },
  ], { duration: 720, easing: "cubic-bezier(.22, .72, .24, 1)", fill: "forwards" });
  flight.finished.then(() => {
    dot.remove();
    if (badge.isConnected) badge.animate([
      { transform: "scale(1)" }, { transform: "scale(1.34)" }, { transform: "scale(1)" },
    ], { duration: 320, easing: "ease-out" });
  }, () => dot.remove());
}

export function ManualProductPurchase({ productId, optionName, variants }: { productId: string; optionName: string; variants: Variant[] }) {
  const addButton = useRef<HTMLButtonElement>(null);
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const selected = variants.find((variant) => variant.id === variantId);
  if (!variants.length) return <p className="muted">This product is not available for purchase yet.</p>;
  async function add() {
    if (!selected || pending) return;
    setPending(true); setError("");
    try {
      await addToCart({ productId, variantId: selected.id, quantity });
      setAdded(true);
      animateAddToBag(addButton.current);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not add this item to your bag."); }
    finally { setPending(false); }
  }
  return <div className="manual-purchase">
    <p className="printine-store-detail__price">${((selected?.priceCents ?? 0) / 100).toFixed(2)}</p>
    {variants.length > 1 ? <div className="manual-purchase__options" role="group" aria-label={optionName}>
      <span>{optionName}</span>
      <div>{variants.map((variant) => <button key={variant.id} type="button" className={variantId === variant.id ? "is-selected" : ""} aria-pressed={variantId === variant.id} onClick={() => { setVariantId(variant.id); setAdded(false); }}>{variant.title}</button>)}</div>
    </div> : null}
    <div className="manual-purchase__actions"><div className="manual-purchase__quantity"><label htmlFor="manual-quantity">Quantity</label><div><button type="button" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => setQuantity((value) => Math.max(1, value - 1))}>−</button><input id="manual-quantity" aria-label="Quantity" type="number" min={1} max={99} value={quantity} onChange={(event) => setQuantity(Math.min(99, Math.max(1, Number(event.target.value) || 1)))} /><button type="button" aria-label="Increase quantity" disabled={quantity >= 99} onClick={() => setQuantity((value) => Math.min(99, value + 1))}>+</button></div></div>
      <button ref={addButton} className="manual-purchase__add" type="button" onClick={add} disabled={pending}>{pending ? "Adding…" : "Add to bag"}</button></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {added ? <p role="status">Added to your bag. <Link href="/cart"><u>View bag →</u></Link></p> : null}
  </div>;
}
