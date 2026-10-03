"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { money } from "@/lib/catalog";
import { findGuestOrder, useStore } from "@/lib/store";

function OrderView() {
  const { orderNo } = useParams<{ orderNo: string }>();
  const params = useSearchParams();
  const token = params.get("access_token") ?? "";
  const { orders, auth } = useStore();
  const guest = token ? findGuestOrder(orderNo, token) : null;
  const owned = auth ? orders.find((o) => o.orderNo === orderNo && o.email === auth.email) : null;
  const order = guest ?? owned;

  if (!order) {
    return (
      <div className="success">
        <h1>Order not found</h1>
        <p className="muted">Guest tracking needs a valid access token. Order numbers alone are not enough.</p>
        <Link className="btn" href="/track-order">Try another order</Link>
      </div>
    );
  }

  return (
    <div className="success">
      <div style={{ fontSize: 45 }}>✓</div>
      <div className="ey">{order.status}</div>
      <h1>Thanks, {order.address.firstName}.</h1>
      <p className="muted">
        Demo order #{order.orderNo} is currently {order.status.toLowerCase()}. No payment was taken or email sent.
      </p>
      <p>
        {order.items.map((i) => (
          <span key={i.title}>
            {i.title} · {i.variant} · {i.previewLabel} · {money(i.unitPrice * i.quantity)}
            <br />
          </span>
        ))}
        {order.shippingMethod ? <><br />{order.shippingMethod} shipping · {money(order.shipping)}</> : null}
        <br />Total {money(order.total)}
      </p>
      <p className="muted">
        {order.address.address1}, {order.address.city}, {order.address.state} {order.address.postal}, {order.address.country}
      </p>
      {order.tracking ? <p>Sample tracking: {order.tracking}</p> : null}
      <Link className="btn" href="/track-order">Track another order</Link>{" "}
      <Link className="btn" href="/">Continue shopping</Link>
      <div style={{ marginTop: 45 }}>
        <h2 style={{ textAlign: "left" }}>Order progress</h2>
        {order.timeline.map((e) => (
          <div className="event" key={e.title}>
            <b>{e.title === "Submitted to Printine" ? "Production queued (demo)" : e.title}</b>
            <div className="muted">{e.detail.includes("Payment received") ? "Demo checkout completed; no payment was taken." : e.detail}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function OrderPage() {
  return (
    <Suspense fallback={<div className="success">Loading order…</div>}>
      <OrderView />
    </Suspense>
  );
}
