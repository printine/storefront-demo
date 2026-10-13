"use client";

import { useEffect, useRef, useState } from "react";
import { X, ZoomIn } from "lucide-react";
import type { StoreOrder } from "@/lib/types";

type Props = { orderId: string; items: StoreOrder["items"] };

const money = (amount: number) => `$${amount.toFixed(2)}`;

export default function OrderItems({ orderId, items }: Props) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previewItem = previewIndex === null ? null : items[previewIndex];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (previewIndex !== null && !dialog.open) dialog.showModal();
    if (previewIndex === null && dialog.open) dialog.close();
  }, [previewIndex]);

  const imageUrl = (index: number) => `/api/admin/orders/${encodeURIComponent(orderId)}/items/${index}/preview`;

  return <div className="box order-items">
    <div className="order-items__head"><h3>Order items</h3><span>{items.length} {items.length === 1 ? "item" : "items"}</span></div>
    <div className="order-items__list">{items.map((item, index) => <div className="order-item" key={`${item.title}-${index}`}>
      {item.previewUrl ? <button className="order-thumbnail order-thumbnail--button" type="button" onClick={() => setPreviewIndex(index)} aria-label={`Enlarge image of ${item.title}`} title="View larger image">
        <img src={imageUrl(index)} alt="" />
        <ZoomIn className="order-thumbnail__zoom" size={17} aria-hidden="true" />
      </button> : <div className="order-thumbnail order-thumbnail--placeholder" aria-label="No product image">✳</div>}
      <div className="order-item__info">
        <strong>{item.title}</strong>
        <div className="order-item__meta"><span className="order-item__variant">{item.variant}</span>{item.personalizationMode && <span className="order-item__mode">{item.personalizationMode === "easy_customize" ? "Easy Customize" : "Full Custom"}</span>}</div>
        <span className="order-item__unit">{money(item.unitPrice)} × {item.quantity}</span>
      </div>
      <strong className="order-item__total">{money(item.unitPrice * item.quantity)}</strong>
    </div>)}</div>
    <dialog className="order-image-dialog" ref={dialogRef} onClose={() => setPreviewIndex(null)} aria-label={previewItem ? `${previewItem.title} image preview` : "Product image preview"}>
      {previewItem && previewIndex !== null && <div className="order-image-dialog__content">
        <div className="order-image-dialog__head"><div><strong>{previewItem.title}</strong><span>{previewItem.variant}</span></div><button type="button" onClick={() => setPreviewIndex(null)} aria-label="Close image preview"><X size={20} aria-hidden="true" /></button></div>
        <img src={imageUrl(previewIndex)} alt={`${previewItem.title} product preview`} />
      </div>}
    </dialog>
  </div>;
}
