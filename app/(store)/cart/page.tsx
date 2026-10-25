"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ShoppingBag, Trash2 } from "lucide-react";
import { money } from "@/lib/catalog";
import { cartLines, cartSubtotalCents } from "@/lib/cart-catalog";
import { usePurchasableProducts } from "@/lib/use-purchasable-products";
import { removeItem, retryCartSync, updateQty, useStore } from "@/lib/store";
import { RemoveCartItemDialog } from "@/components/RemoveCartItemDialog";
import { prepareCartOrderPreviews } from "@/lib/prepare-order-previews";
import { ProductPlaceholder } from "@/components/ProductArtwork";

export default function CartPage() {
  const { cart, authReady, cartSyncError } = useStore();
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const changing = useRef(false);
  const previewKey = JSON.stringify(cart.filter(item => item.personalizationMode).map(item => ({ personalizationMode: item.personalizationMode, designSessionId: item.designSessionId, designReference: item.designReference })));
  useEffect(() => { if (authReady && !cartSyncError) void prepareCartOrderPreviews(JSON.parse(previewKey)).catch(() => {}); }, [authReady, cartSyncError, previewKey]);
  const { products, loading, error } = usePurchasableProducts();
  const lines = cartLines(cart, products);
  const subtotalCents = cartSubtotalCents(cart, products);
  const unavailable = !loading && lines.some(({ item, product, variant }) => !product || !variant ||
    (product.sourceKind === "model" && (item.personalizationMode !== "full_custom" || !item.designSessionId || !item.designReference || !item.previewUrl)) ||
    (product.sourceKind === "design_product" && (product.customizationMode === "easy_customize"
      ? item.personalizationMode !== "easy_customize" || !item.designSessionId || !item.designReference || !item.previewUrl
      : product.customizationMode !== "ready_to_buy" || item.personalizationMode !== undefined)));
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);

  async function change(action: () => Promise<void>) {
    if (changing.current) return false;
    changing.current = true;
    setPending(true); setActionError("");
    try { await action(); return true; }
    catch (cause) { setActionError(cause instanceof Error ? cause.message : "Could not update your bag."); return false; }
    finally { changing.current = false; setPending(false); }
  }

  if (!authReady) return <div className="w cart-empty-page"><p className="muted">Loading your bag…</p></div>;

  if (cart.length === 0) {
    return <div className="w cart-empty-page">
      {cartSyncError ? <div className="err" role="alert">Your bag could not sync: {cartSyncError} <button type="button" onClick={() => void change(retryCartSync)}>Try again</button></div> : null}
      <section className="cart-empty-state">
        <span className="cart-empty-state__icon" aria-hidden="true"><ShoppingBag size={34} strokeWidth={1.5} /></span>
        <span className="ey">YOUR BAG</span>
        <h1>Nothing in your bag yet.</h1>
        <p>Explore the collection and save something you love for checkout.</p>
        <Link className="btn dark cart-empty-state__button" href="/shop">Explore products <ArrowRight size={17} aria-hidden="true" /></Link>
      </section>
    </div>;
  }

  return (
    <div className="w cart-page">
      <div className="cart-page__heading">
        <div><span className="ey">YOUR SELECTION</span><h1>Your bag <span>({itemCount})</span></h1><p>Review your items before checkout.</p></div>
        <Link href="/shop" className="cart-page__continue"><ArrowLeft size={16} aria-hidden="true" /> Continue shopping</Link>
      </div>
      <div className="cart-page__layout">
        <section className="cart-page__items" aria-label="Items in your bag">
          {cartSyncError ? <div className="err" role="alert">Your bag could not sync: {cartSyncError} <button type="button" onClick={() => void change(retryCartSync)} disabled={pending}>Try again</button></div> : null}
          {actionError ? <p className="err" role="alert">{actionError}</p> : null}
          {error ? <p className="err" role="alert">{error}</p> : null}
          {loading ? <div className="cart-page__loading" role="status">Loading your bag…</div> : lines.map(({ item, product, variant }) => (
            <article className="cart-line" key={item.id}>
              <div className="cart-line__image">{(item.personalizationMode ? item.previewUrl : product?.imageUrl) ? <img src={(item.personalizationMode ? item.previewUrl : product?.imageUrl)!} alt="" /> : <ProductPlaceholder title={product?.title ?? ""} />}</div>
              <div className="cart-line__details">
                {product ? <Link className="cart-line__title" href={`/products/printine/${encodeURIComponent(product.slug)}`}>{product.title}</Link> : <strong className="cart-line__title">Product unavailable</strong>}
                <p className="cart-line__variant">{variant ? item.specificationTitle || variant.title : "This item is no longer available."}</p>
                {item.personalizationMode === "full_custom" ? <p className="cart-line__variant">Full Custom · Your saved design {product ? <Link className="cart-line__edit" href={`/customize/${encodeURIComponent(product.id)}?variant=${encodeURIComponent(item.variantId)}&draft=${encodeURIComponent(item.designSessionId ?? "")}`}>Edit design →</Link> : null}</p> : null}
                {item.personalizationMode === "easy_customize" ? <p className="cart-line__variant">Easy Customize · Your saved design</p> : null}
                {variant ? <p className="cart-line__unit">{money(variant.priceCents / 100)} each</p> : null}
                <div className="cart-line__actions">
                  {variant ? <div className="cart-line__quantity" aria-label={`Quantity for ${product?.title ?? "item"}`}>
                    <button type="button" aria-label={`Decrease quantity of ${product?.title ?? "item"}`} disabled={pending || item.quantity <= 1} onClick={() => void change(() => updateQty(item.id, item.quantity - 1))}>−</button>
                    <span aria-live="polite">{item.quantity}</span>
                    <button type="button" aria-label={`Increase quantity of ${product?.title ?? "item"}`} disabled={pending || item.quantity >= 99} onClick={() => void change(() => updateQty(item.id, item.quantity + 1))}>+</button>
                  </div> : null}
                  <button className="cart-line__remove" type="button" disabled={pending} onClick={() => { setActionError(""); setRemoving({ id: item.id, title: product?.title ?? "Unavailable item" }); }}><Trash2 size={15} aria-hidden="true" /> Remove</button>
                </div>
              </div>
              <strong className="cart-line__total">{variant ? money(variant.priceCents * item.quantity / 100) : "—"}</strong>
            </article>
          ))}
          <Link href="/shop" className="cart-page__browse">Explore more products <ArrowRight size={16} aria-hidden="true" /></Link>
        </section>
        <aside className="cart-summary" aria-label="Order summary">
          <div className="cart-summary__head"><ShoppingBag size={19} strokeWidth={1.7} aria-hidden="true" /><h2>Order summary</h2></div>
          <div className="cart-summary__row"><span>Items ({itemCount})</span><strong>{money(subtotalCents / 100)}</strong></div>
          <div className="cart-summary__row"><span>Shipping</span><span>Calculated at checkout</span></div>
          <div className="cart-summary__total" aria-live="polite"><span>Subtotal</span><strong>{money(subtotalCents / 100)}</strong></div>
          <p className="cart-summary__note">Shipping and the final total are shown at checkout.</p>
          {cart.length && !pending && !cartSyncError && !loading && !error && !unavailable ? <Link className="cart-summary__checkout" href="/checkout">Continue to checkout <ArrowRight size={17} aria-hidden="true" /></Link> : <button className="cart-summary__checkout" disabled>Continue to checkout <ArrowRight size={17} aria-hidden="true" /></button>}
          {unavailable ? <p className="err">Remove unavailable items to continue.</p> : null}
          <p className="cart-summary__foot">Demo checkout · No payment will be collected</p>
        </aside>
      </div>
      {removing ? <RemoveCartItemDialog title={removing.title} busy={pending} error={actionError} onCancel={() => { if (!pending) setRemoving(null); }} onConfirm={() => { const id = removing.id; void change(() => removeItem(id)).then(removed => { if (removed) setRemoving(null); }); }} /> : null}
    </div>
  );
}
