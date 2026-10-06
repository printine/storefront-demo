"use client";

import { useState } from "react";
import type { ProductMediaItem } from "@/lib/product-media";

export function StoreProductGallery({ images, title, altTexts = [], media }: { images: string[]; title: string; altTexts?: string[]; media?: ProductMediaItem[] }) {
  const [selected, setSelected] = useState(0);
  const items = media ?? images.map((url, index) => ({ id: url, type: "image" as const, url, name: altTexts[index] || `${title} · image ${index + 1}` }));
  if (!items.length) return <div className="printine-store-detail__image"><div className="printine-store-detail__placeholder" aria-hidden="true">{title.charAt(0)}</div></div>;
  const active = Math.min(selected, items.length - 1);
  const item = items[active];
  const poster = items.find((entry) => entry.type === "image")?.url;
  return <div className="printine-store-detail__gallery">
    <div className="printine-store-detail__image">{item.type === "video" ? <video key={item.id} src={item.url} controls playsInline preload="none" poster={poster} aria-label={item.name}>Your browser does not support video playback.</video> : <img src={item.url} alt={item.name} />}</div>
    {items.length > 1 ? <div className="printine-store-detail__thumbs" role="group" aria-label="Product media">{items.map((entry, index) => <button type="button" key={entry.id} className={index === active ? "is-active" : ""} aria-label={`Show ${entry.name}`} aria-pressed={index === active} onClick={() => setSelected(index)}>{entry.type === "video" ? <span className="product-video-thumb" aria-hidden="true">▶ Video</span> : <img src={entry.url} alt="" />}</button>)}</div> : null}
  </div>;
}
