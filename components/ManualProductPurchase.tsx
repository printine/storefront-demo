"use client";

import { productOptionLabel } from "@/lib/product-option-label";

import { useRef, useState } from "react";
import Link from "next/link";
import { addToCart } from "@/lib/store";
import { animateAddToBag } from "@/lib/cart-animation";
import { variantTint } from "@/lib/variant-tint";
import { useSetVariantTint } from "./VariantTint";

type Variant = { id: string; title: string; priceCents: number };

export function ManualProductPurchase({ productId, optionName, variants }: { productId: string; optionName: string; variants: Variant[] }) {
  const addButton = useRef<HTMLButtonElement>(null);
  const setTint = useSetVariantTint();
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
    {variants.length > 1 ? <div className="manual-purchase__options" role="group" aria-label={productOptionLabel(optionName)}>
      <span>{productOptionLabel(optionName)}</span>
      <div>{variants.map((variant) => <button key={variant.id} type="button" className={variantId === variant.id ? "is-selected" : ""} aria-pressed={variantId === variant.id} onClick={() => { setVariantId(variant.id); setAdded(false); setTint(variantTint(variant.title)); }}>{variant.title}</button>)}</div>
    </div> : null}
    <div className="manual-purchase__actions"><div className="manual-purchase__quantity"><label htmlFor="manual-quantity">Quantity</label><div><button type="button" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => setQuantity((value) => Math.max(1, value - 1))}>−</button><input id="manual-quantity" aria-label="Quantity" type="number" min={1} max={99} value={quantity} onChange={(event) => setQuantity(Math.min(99, Math.max(1, Number(event.target.value) || 1)))} /><button type="button" aria-label="Increase quantity" disabled={quantity >= 99} onClick={() => setQuantity((value) => Math.min(99, value + 1))}>+</button></div></div>
      <button ref={addButton} className="manual-purchase__add" type="button" onClick={add} disabled={pending}>{pending ? "Adding…" : "Add to bag"}</button></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {added ? <p className="manual-purchase__added" role="status"><span>✓ Added to your bag.</span><Link href="/cart">View bag →</Link></p> : null}
  </div>;
}
