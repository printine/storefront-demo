"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, X } from "lucide-react";
import type { DemoOrder } from "@/lib/server/demo-orders";

export type PeekKind = "customer" | "items";
export type PeekPosition = { left: number; top: number; width: number };

type Props = {
  order: DemoOrder;
  kind: PeekKind;
  position: PeekPosition;
  orderCount: number;
  onClose: () => void;
  trigger: HTMLButtonElement | null;
};

const fulfillmentLabels = { unfulfilled: "Unfulfilled", in_progress: "In progress", on_hold: "On hold", partially_fulfilled: "Partially fulfilled", fulfilled: "Fulfilled", delivered: "Delivered", cancelled: "Cancelled" } as const;

export default function OrderListPeek({ order, kind, position, orderCount, onClose, trigger }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node) || panelRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".orders-page__peek-trigger")) return;
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") { onClose(); trigger?.focus(); }
    }
    function onScroll(event: Event) {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      onClose();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose, trigger]);

  const name = `${order.address.firstName} ${order.address.lastName}`.trim() || "Customer";
  const region = [order.address.city, order.address.state, order.address.country].filter(Boolean).join(", ");
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const customerUrl = order.customerId ? `/admin/customers/${encodeURIComponent(order.customerId)}` : `/admin/orders/${encodeURIComponent(order.id)}`;

  return createPortal(<div id="order-list-peek" ref={panelRef} className={`orders-page__peek orders-page__peek--${kind}`} role="dialog" aria-label={kind === "customer" ? `Customer details for ${name}` : `Items in order ${order.orderNo}`} style={position}>
    <button className="orders-page__peek-close" type="button" aria-label="Close preview" onClick={() => { onClose(); trigger?.focus(); }}><X size={17} aria-hidden="true" /></button>
    {kind === "customer" ? <>
      <h3>{name}</h3>
      <p className="orders-page__peek-region">{region || "Location not provided"}</p>
      <p className="orders-page__peek-count">{orderCount} {orderCount === 1 ? "order" : "orders"} · {order.customerId ? "Account" : "Guest checkout"}</p>
      <div className="orders-page__peek-address"><strong>Shipping address</strong><address>
        {order.address.address1 ? <span>{order.address.address1}</span> : <span>No street address saved</span>}
        {order.address.address2 && <span>{order.address.address2}</span>}
        <span>{[order.address.city, order.address.state, order.address.postal].filter(Boolean).join(", ")}</span>
        {order.address.country && <span>{order.address.country}</span>}
      </address></div>
      <div className="orders-page__peek-contact"><span>{order.email}</span>{order.address.phone && <span>{order.address.phone}</span>}</div>
      <Link className="orders-page__peek-link" href={customerUrl}>{order.customerId ? "View customer" : "View order"}<ArrowUpRight size={15} aria-hidden="true" /></Link>
    </> : <>
      <div className="orders-page__peek-heading"><div><h3>Order items</h3><p>{count} {count === 1 ? "item" : "items"} in this order</p></div><span className={`orders-page__status orders-page__status--${order.fulfillmentStatus}`}>{fulfillmentLabels[order.fulfillmentStatus]}</span></div>
      <div className="orders-page__peek-items">{order.items.map((item, index) => <div className="orders-page__peek-item" key={`${index}-${item.title}`}>
        <div className="orders-page__peek-image">{item.previewUrl ? <img src={`/api/admin/orders/${encodeURIComponent(order.id)}/items/${index}/preview`} alt="" /> : <span aria-hidden="true">✳</span>}</div>
        <div className="orders-page__peek-item-info"><strong>{item.title}</strong><span>{item.variant}{item.personalizationMode ? ` · ${item.personalizationMode === "easy_customize" ? "Easy Customize" : "Full Custom"}` : ""}</span><small>${item.unitPrice.toFixed(2)} each</small></div>
        <span className="orders-page__peek-quantity">× {item.quantity}</span>
      </div>)}</div>
      <Link className="orders-page__peek-link" href={`/admin/orders/${encodeURIComponent(order.id)}`}>View order<ArrowUpRight size={15} aria-hidden="true" /></Link>
    </>}
  </div>, document.body);
}
