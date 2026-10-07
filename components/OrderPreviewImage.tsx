"use client";

import { useRef } from "react";
import { X, ZoomIn } from "lucide-react";

export default function OrderPreviewImage({ src, title, variant }: { src: string; title: string; variant?: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  return <>
    <button
      className="order-confirmation__item-art order-confirmation__item-art--button"
      type="button"
      aria-label={`Enlarge image of ${title}`}
      aria-haspopup="dialog"
      title="View larger image"
      onClick={() => dialogRef.current?.showModal()}
    >
      <img src={src} alt="" />
      <span className="order-confirmation__item-zoom" aria-hidden="true"><ZoomIn size={13} /></span>
    </button>
    <dialog
      className="order-preview-dialog"
      ref={dialogRef}
      aria-label={`${title} image preview`}
      onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
    >
      <div className="order-preview-dialog__content">
        <div className="order-preview-dialog__head">
          <div><strong>{title}</strong>{variant ? <span>{variant}</span> : null}</div>
          <button type="button" aria-label="Close image preview" onClick={() => dialogRef.current?.close()}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="order-preview-dialog__image"><img src={src} alt={`${title} saved order preview`} /></div>
      </div>
    </dialog>
  </>;
}
