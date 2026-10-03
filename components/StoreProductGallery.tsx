"use client";

import { useState } from "react";

export function StoreProductGallery({ images, title }: { images: string[]; title: string }) {
  const [selected, setSelected] = useState(0);
  if (!images.length) return <div className="printine-store-detail__image"><div className="printine-store-detail__placeholder" aria-hidden="true">{title.charAt(0)}</div></div>;
  const active = Math.min(selected, images.length - 1);
  return <div className="printine-store-detail__gallery">
    <div className="printine-store-detail__image"><img src={images[active]} alt={`${title} · image ${active + 1} of ${images.length}`} /></div>
    {images.length > 1 ? <div className="printine-store-detail__thumbs" role="group" aria-label="Product photos">{images.map((url, index) => <button type="button" key={`${url}-${index}`} className={index === active ? "is-active" : ""} aria-label={`Show image ${index + 1}`} aria-pressed={index === active} onClick={() => setSelected(index)}><img src={url} alt="" /></button>)}</div> : null}
  </div>;
}
