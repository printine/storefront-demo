"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { money } from "@/lib/catalog";
import { useStore } from "@/lib/store";
import type { StoreOrder } from "@/lib/types";
import { ArrowRight, Check, Copy, Mail, MapPin, PackageCheck } from "lucide-react";
import OrderPreviewImage from "@/components/OrderPreviewImage";

function OrderState({ title, message }: { title: string; message?: string }) {
  return <main className="order-confirmation"><div className="w order-confirmation__state">
    <span className="order-confirmation__eyebrow">Order details</span>
    <h1>{title}</h1>
    {message ? <p>{message}</p> : null}
    {message ? <Link className="order-confirmation__button order-confirmation__button--primary" href="/track-order">Find an order <ArrowRight size={17} /></Link> : null}
  </div></main>;
}

function CopyOrderNumber({ orderNo }: { orderNo: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  async function copy() {
    setStatus("idle");
    try {
      await navigator.clipboard.writeText(orderNo);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return <div>
    <div className="order-confirmation__number-label"><span>Order number</span><span role="status" aria-live="polite">{status === "copied" ? "Copied" : ""}</span></div>
    <button className="order-confirmation__copy-number" type="button" onClick={copy} aria-label={`Copy order number ${orderNo}`} title="Copy order number">
      <strong>#{orderNo}</strong>{status === "copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
    </button>
    {status === "error" ? <small className="order-confirmation__copy-error" role="alert">Couldn’t copy. Select the order number to copy it manually.</small> : null}
  </div>;
}

function OrderView() {
  const { orderNo } = useParams<{ orderNo: string }>();
  const params = useSearchParams();
  const token = params.get("access_token") ?? "";
  const { auth } = useStore();
  const [saved, setSaved] = useState<StoreOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState("");
  useEffect(() => {
    let active = true;
    fetch(`/api/store/orders/${encodeURIComponent(orderNo)}${token ? `?access_token=${encodeURIComponent(token)}` : ""}`, { credentials: "same-origin", cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ order: StoreOrder }> : null)
      .then((result) => { if (active && result) setSaved(result.order); })
      .catch(() => null)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orderNo, token]);
  const order = saved;

  async function saveToAccount() {
    setClaiming(true); setClaimError("");
    try {
      const response = await fetch("/api/store/account/orders", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "x-printine-request": "1" }, body: JSON.stringify({ orderNo, accessToken: token }) });
      const result = await response.json() as { order?: StoreOrder; error?: string };
      if (!response.ok || !result.order) throw new Error(result.error || "Could not save order.");
      setClaimed(true);
    } catch (cause) { setClaimError(cause instanceof Error ? cause.message : "Could not save order."); }
    finally { setClaiming(false); }
  }

  if (loading && !order) return <OrderState title="Loading your order…" />;

  if (!order) {
    return <OrderState title="We couldn't find that order" message="Check the order number and access link, then try again." />;
  }

  const itemCount = order.items.reduce((total, item) => total + item.quantity, 0);
  const firstName = order.address.firstName.trim() || "there";

  return (
    <main className="order-confirmation">
      <div className="w order-confirmation__container">
        <Link className="order-confirmation__back" href="/shop">← Back to shop</Link>
        <section className="order-confirmation__hero" aria-labelledby="order-confirmation-title">
          <div className="order-confirmation__hero-copy">
            <span className="order-confirmation__mark" aria-hidden="true"><Check size={28} strokeWidth={2.4} /></span>
            <span className="order-confirmation__eyebrow">{order.status}</span>
            <h1 id="order-confirmation-title">Thank you, {firstName}.</h1>
            <p>Your order is saved. You can return to this page to check its details at any time.</p>
            {order.fulfillmentPending ? <p role="status">Your shop order is saved. Printine confirmation and artwork archival are continuing in the background.</p> : null}
            <div className="order-confirmation__actions">
              <Link className="order-confirmation__button order-confirmation__button--primary" href="/shop">Continue shopping <ArrowRight size={17} /></Link>
              <Link className="order-confirmation__button order-confirmation__button--secondary" href="/track-order">Find another order</Link>
              {token && auth && auth.email.toLowerCase() === order.email.toLowerCase() && !claimed ? <button className="order-confirmation__button order-confirmation__button--secondary" type="button" onClick={saveToAccount} disabled={claiming}>{claiming ? "Saving…" : "Save to my account"}</button> : null}
              {claimed ? <Link className="order-confirmation__button order-confirmation__button--secondary" href="/account">Saved · View my account</Link> : null}
            </div>
            {claimError ? <p role="alert">{claimError}</p> : null}
          </div>
          <div className="order-confirmation__reference">
            <CopyOrderNumber key={order.orderNo} orderNo={order.orderNo} />
            <small>Placed {order.date}</small>
            <div className="order-confirmation__reference-rule" />
            <p>{order.paymentStatus === "paid" ? "Paid with Stripe in test mode. No real money was charged or email sent." : order.paymentStatus === "pending" ? "Payment hasn’t been confirmed yet. Production starts after Stripe confirms it." : order.paymentStatus === "expired" ? "This order wasn’t paid, so nothing was sent for production." : "This is a demo checkout. No payment was taken or email sent."}</p>
          </div>
        </section>

        <div className="order-confirmation__grid">
          <div className="order-confirmation__main">
            <section className="order-confirmation__card" aria-labelledby="order-summary-title">
              <div className="order-confirmation__card-head"><div><span className="order-confirmation__card-kicker">Your purchase</span><h2 id="order-summary-title">Order summary</h2></div><span className="order-confirmation__count">{itemCount} item{itemCount === 1 ? "" : "s"}</span></div>
              <div className="order-confirmation__items">{order.items.map((item, index) => <div className="order-confirmation__item" key={`${item.title}-${item.variant}-${index}`}>
                {item.previewUrl ? <OrderPreviewImage src={`${item.previewUrl}${token ? `?access_token=${encodeURIComponent(token)}` : ""}`} title={item.title} variant={item.variant} /> : <div className="order-confirmation__item-art" aria-hidden="true">{Array.from(item.title)[0] ?? "✳"}</div>}
                <div className="order-confirmation__item-info"><strong>{item.title}</strong><span>{item.variant || "Default"} · {item.personalizationMode ? `${item.personalizationMode === "easy_customize" ? "Easy Customize" : "Full Custom"} · ` : ""}Qty {item.quantity}</span></div>
                <strong className="order-confirmation__item-price">{money(item.unitPrice * item.quantity)}</strong>
              </div>)}</div>
              <div className="order-confirmation__totals"><div><span>Subtotal</span><strong>{money(order.subtotal)}</strong></div><div><span>Shipping{order.shippingMethod ? ` · ${order.shippingMethod}` : ""}</span><strong>{money(order.shipping)}</strong></div><div className="order-confirmation__total"><span>Total</span><strong>{money(order.total)}</strong></div></div>
            </section>
            {order.fulfillments?.length ? <section className="order-confirmation__card" aria-labelledby="order-shipments-title">
              <div className="order-confirmation__card-head"><div><span className="order-confirmation__card-kicker">Delivery progress</span><h2 id="order-shipments-title">{order.fulfillments.length === 1 ? "Your shipment" : `${order.fulfillments.length} separate fulfillments`}</h2></div><PackageCheck size={22} strokeWidth={1.7} aria-hidden="true" /></div>
              <div className="order-confirmation__fulfillments">{order.fulfillments.map((fulfillment, index) => <div className="order-confirmation__fulfillment" key={fulfillment.id}>
                <div><strong>{fulfillment.provider === "printine" ? "Printine custom products" : "Store products"}</strong><span>{(fulfillment.status === "on_hold" ? "needs attention" : fulfillment.shippingSummary?.status === "partially_shipped" ? "partially shipped" : fulfillment.shippingSummary?.status === "partially_delivered" ? "partially delivered" : fulfillment.status.replaceAll("_", " "))}</span></div>
                <p>{fulfillment.items.map((item) => `${order.items[item.index]?.title ?? "Product"} × ${item.quantity}`).join(", ")}</p>
                {fulfillment.shippingSummary ? <p>Shipped {fulfillment.shippingSummary.shipped_quantity} of {fulfillment.shippingSummary.total_quantity} · {fulfillment.shippingSummary.remaining_quantity} awaiting shipment</p> : null}
                {fulfillment.shippingSummary?.cancelled_quantity ? <p>{fulfillment.shippingSummary.cancelled_quantity} item(s) cancelled after fulfillment review. Original purchase remains recorded; no refund has been issued by this Sandbox flow.</p> : null}
                {fulfillment.changeSummary?.active ? <p role="status">{fulfillment.changeSummary.active.type === "cancel_items" ? "Cancellation request" : "Address change request"} processing. Fulfillment confirmation is pending.</p> : fulfillment.changeSummary?.latest ? <p>{fulfillment.changeSummary.latest.type === "cancel_items" ? "Cancellation" : "Address change"}: {fulfillment.changeSummary.latest.status.replaceAll("_", " ")}.</p> : null}
                {fulfillment.shipments?.length ? fulfillment.shipments.map(s => <div key={s.id}><p className="order-confirmation__fulfillment-tracking">Package {s.sequence} · {s.status} · {s.carrier} · {s.tracking_number}</p><p>{s.items.map(line => `${line.external_item_id !== null && /^\d+$/.test(line.external_item_id) ? order.items[Number(line.external_item_id)]?.title ?? "Product" : "Product"} × ${line.quantity}`).join(", ")}</p></div>) : fulfillment.tracking.map((entry, trackingIndex) => <p className="order-confirmation__fulfillment-tracking" key={trackingIndex}>{entry.carrier} · {entry.number}</p>)}
                {order.fulfillments!.length > 1 && <small>Fulfillment {index + 1} of {order.fulfillments!.length}</small>}
              </div>)}</div>
            </section> : null}
            <section className="order-confirmation__card" aria-labelledby="order-progress-title">
              <div className="order-confirmation__card-head"><div><span className="order-confirmation__card-kicker">Updates</span><h2 id="order-progress-title">Order progress</h2></div><PackageCheck size={22} strokeWidth={1.7} aria-hidden="true" /></div>
              <ol className="order-confirmation__timeline">{order.timeline.map((event, index) => <li key={`${event.title}-${index}`}><span className="order-confirmation__timeline-dot" aria-hidden="true">{index === 0 ? <Check size={13} strokeWidth={2.5} /> : null}</span><div><strong>{event.title === "Submitted to Printine" ? "Production queued (demo)" : event.title}</strong><p>{event.detail.includes("Payment received") ? "Demo checkout completed; no payment was taken." : event.detail}</p></div></li>)}</ol>
            </section>
          </div>
          <aside className="order-confirmation__side">
            <section className="order-confirmation__card" aria-labelledby="delivery-title">
              <div className="order-confirmation__card-head"><div><span className="order-confirmation__card-kicker">Shipping</span><h2 id="delivery-title">Delivery details</h2></div><MapPin size={22} strokeWidth={1.7} aria-hidden="true" /></div>
              <div className="order-confirmation__detail"><span>Ship to</span><strong>{order.address.firstName} {order.address.lastName}</strong><p>{order.address.address1}{order.address.address2 ? <><br />{order.address.address2}</> : null}<br />{order.address.city}{order.address.state ? `, ${order.address.state}` : ""} {order.address.postal}<br />{order.address.country}</p></div>
              <div className="order-confirmation__detail"><span>Contact</span><p className="order-confirmation__contact"><Mail size={15} aria-hidden="true" /><span>{order.email}</span></p>{order.address.phone ? <p>{order.address.phone}</p> : null}</div>
              {order.tracking ? <div className="order-confirmation__detail"><span>Tracking</span><p>{order.tracking}</p></div> : null}
            </section>
            <div className="order-confirmation__help"><span>Need to look up this order later?</span><p>Keep this page link so you can return to your order details.</p></div>
          </aside>
        </div>
      </div>
    </main>
  );
}

export default function OrderPage() {
  return (
    <Suspense fallback={<OrderState title="Loading your order…" />}>
      <OrderView />
    </Suspense>
  );
}
