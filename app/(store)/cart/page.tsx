"use client";

import Link from "next/link";
import { PRODUCTS, money } from "@/lib/catalog";
import { removeItem, updateQty, useStore } from "@/lib/store";

export default function CartPage() {
  const { cart } = useStore();
  const lines = cart.map((item) => {
    const product = PRODUCTS.find((p) => p.id === item.productId);
    const variant = product?.variants.find((v) => v.id === item.variantId);
    return { item, product, variant };
  });
  const subtotal = lines.reduce((n, l) => n + (l.variant?.price ?? 0) * l.item.quantity, 0);

  return (
    <div className="w">
      <div className="layout">
        <div>
          <h1 className="title" style={{ fontSize: 38 }}>Your bag</h1>
          {lines.length === 0 ? (
            <p className="muted">
              Your bag is empty. <Link href="/shop"><u>Start creating</u></Link>
            </p>
          ) : (
            lines.map(({ item, product, variant }) => (
              <div className="item" key={item.id}>
                <div className="thumb">{item.previewUrl || "Preview"}</div>
                <div>
                  <b>{product?.title}</b>
                  <p className="muted">
                    {variant?.title}
                    {item.personalizationMode ? (
                      <>
                        <br />
                        Custom design: {item.snapshot?.customText || item.snapshot?.fullText || item.snapshot?.name || "Saved"}
                      </>
                    ) : null}
                  </p>
                  {item.personalizationMode ? (
                    <Link href={`/products/${product?.slug}`}>
                      <u>Edit design</u>
                    </Link>
                  ) : null}
                  <div>
                    <button className="link" type="button" onClick={() => updateQty(item.id, item.quantity - 1)}>−</button>
                    {" "}
                    {item.quantity}
                    {" "}
                    <button className="link" type="button" onClick={() => updateQty(item.id, item.quantity + 1)}>+</button>
                    {" · "}
                    <button className="link" type="button" onClick={() => removeItem(item.id)}>Remove</button>
                  </div>
                </div>
                <strong>{money((variant?.price ?? 0) * item.quantity)}</strong>
              </div>
            ))
          )}
        </div>
        <aside className="summary">
          <h2>Order summary</h2>
          <div className="row"><span>Subtotal</span><b>{money(subtotal)}</b></div>
          <div className="row"><span>Shipping</span><span>At checkout</span></div>
          <hr />
          <div className="row"><b>Total</b><b>{money(subtotal)}</b></div>
          <Link className="btn dark" style={{ width: "100%", display: "block" }} href="/checkout">
            Checkout
          </Link>
          <p className="muted">No account required. Guest checkout is available.</p>
        </aside>
      </div>
    </div>
  );
}
