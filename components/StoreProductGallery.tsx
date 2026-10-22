"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, ZoomIn } from "lucide-react";
import type { ProductMediaItem } from "@/lib/product-media";
import { ProductPlaceholder } from "./ProductArtwork";

const ProductMediaLightbox = dynamic(() => import("./ProductMediaLightbox"), { ssr: false });
const scrollBehavior = (): ScrollBehavior => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

export function StoreProductGallery({ images, title, altTexts = [], media, selectedMediaId, onSelectedMediaChange, minimalPreview = false, stageOverlay, thumbnailPicker, navigation }: { images: string[]; title: string; altTexts?: string[]; media?: ProductMediaItem[]; selectedMediaId?: string; onSelectedMediaChange?: (id: string) => void; minimalPreview?: boolean; stageOverlay?: ReactNode; thumbnailPicker?: ReactNode; navigation?: { current: number; total: number; onStep: (direction: -1 | 1) => void } }) {
  const [selected, setSelected] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [edges, setEdges] = useState({ start: true, end: true });
  const strip = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  const suppressTap = useRef(false);
  const suppressThumbnailClick = useRef(false);
  const items = media ?? images.map((url, index) => ({ id: url, type: "image" as const, url, name: altTexts[index] || `${title} · image ${index + 1}` }));
  const controlledIndex = selectedMediaId === undefined ? -1 : items.findIndex(item => item.id === selectedMediaId);
  const active = controlledIndex >= 0 ? controlledIndex : Math.min(selected, Math.max(0, items.length - 1));
  const activeId = items[active]?.id;
  const total = navigation?.total ?? items.length;
  const position = navigation?.current ?? active + 1;
  useEffect(() => { if (activeId && selectedMediaId === undefined) onSelectedMediaChange?.(activeId); }, [activeId, onSelectedMediaChange, selectedMediaId]);

  useEffect(() => {
    const node = strip.current;
    if (!node) return;
    const measure = () => setEdges({ start: node.scrollLeft < 2, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 2 });
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    node.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => { resize.disconnect(); node.removeEventListener("scroll", measure); };
  }, [items.length]);

  useEffect(() => {
    const node = strip.current, thumbnail = node?.children[active] as HTMLElement | undefined;
    if (!node || !thumbnail) return;
    const offset = thumbnail.getBoundingClientRect().left - node.getBoundingClientRect().left;
    if (offset < 0 || offset + thumbnail.offsetWidth > node.clientWidth) {
      node.scrollTo({ left: node.scrollLeft + offset - (node.clientWidth - thumbnail.offsetWidth) / 2, behavior: scrollBehavior() });
    }
  }, [active]);

  function choose(index: number) {
    if (!items.length) return;
    const next = (index + items.length) % items.length;
    setSelected(next);
    if (selectedMediaId !== undefined) onSelectedMediaChange?.(items[next].id);
  }
  function step(direction: -1 | 1) {
    if (navigation) navigation.onStep(direction);
    else choose(active + direction);
  }
  function swipeStart(event: PointerEvent<HTMLElement>) {
    suppressTap.current = false;
    swipe.current = event.pointerType === "touch" && event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }
  function swipeEnd(event: PointerEvent<HTMLElement>) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId || total < 2) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      suppressTap.current = true;
      step(dx < 0 ? 1 : -1);
    }
  }
  function scrollThumbnails(direction: number) {
    const node = strip.current;
    node?.scrollBy({ left: direction * node.clientWidth * .8, behavior: scrollBehavior() });
  }

  if (!items.length) return <div className="printine-store-detail__image product-gallery__stage"><ProductPlaceholder className="printine-store-detail__placeholder" title={title} large />{stageOverlay}</div>;
  const item = items[active];
  const poster = items.find((entry) => entry.type === "image")?.url;
  return <div className="printine-store-detail__gallery" onKeyDown={event => {
    if (minimalPreview || previewOpen || (event.target as HTMLElement).tagName === "VIDEO" || !["ArrowLeft", "ArrowRight"].includes(event.key) || total < 2) return;
    event.preventDefault(); step(event.key === "ArrowRight" ? 1 : -1);
  }}>
    <div className="printine-store-detail__image product-gallery__stage">
      {item.type === "video" ? <video key={item.id} src={item.url} controls playsInline preload="none" poster={poster} aria-label={item.name}>Your browser does not support video playback.</video> : minimalPreview ? <div className="product-gallery__preview"><img src={item.url} alt={item.name} draggable={false} /></div> : <button type="button" className="product-gallery__enlarge" aria-label={`Enlarge ${item.name}`} aria-haspopup="dialog"
        onPointerDown={swipeStart} onPointerUp={swipeEnd} onPointerCancel={() => { swipe.current = null; }}
        onClick={() => { if (!suppressTap.current) setPreviewOpen(true); }}>
        <img src={item.url} alt={item.name} draggable={false} />
        <span className="product-gallery__zoom-hint"><ZoomIn size={16} aria-hidden="true" /> View larger</span>
      </button>}
      {!minimalPreview && total > 1 ? <><button type="button" className="product-gallery__arrow product-gallery__arrow--previous" aria-label="Previous product media" onClick={() => step(-1)}><ChevronLeft size={20} aria-hidden="true" /></button><button type="button" className="product-gallery__arrow product-gallery__arrow--next" aria-label="Next product media" onClick={() => step(1)}><ChevronRight size={20} aria-hidden="true" /></button></> : null}
      {!minimalPreview && total > 1 ? <span className="product-gallery__count" role="status" aria-live="polite" aria-label={`Media ${position} of ${total}`}>{position} / {total}</span> : null}
      {stageOverlay}
    </div>
    {thumbnailPicker !== undefined ? thumbnailPicker : items.length > 1 ? <div className="product-gallery__thumbnail-row">
      <button type="button" className="product-gallery__scroll" aria-label="Scroll thumbnails left" disabled={edges.start} onClick={() => scrollThumbnails(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
      <div ref={strip} className="printine-store-detail__thumbs" role="group" aria-label="Product media"
        onPointerDown={event => { suppressThumbnailClick.current = false; if (event.pointerType === "mouse" && event.button === 0) drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, moved: false }; }}
        onPointerMove={event => { const start = drag.current; if (!start) return; const dx = event.clientX - start.x; if (Math.abs(dx) > 6 || start.moved) { start.moved = true; suppressThumbnailClick.current = true; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.scrollLeft = start.left - dx; event.preventDefault(); } }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }}
        onPointerLeave={() => { if (!drag.current?.moved) drag.current = null; }}
        onClickCapture={event => { if (suppressThumbnailClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); } }}>
        {items.map((entry, index) => <button type="button" key={entry.id} className={index === active ? "is-active" : ""} aria-label={`Show ${entry.name}`} aria-pressed={index === active} onClick={() => choose(index)}>{entry.type === "video" ? <span className="product-video-thumb" aria-hidden="true">▶ Video</span> : <img src={entry.url} alt="" draggable={false} />}</button>)}
      </div>
      <button type="button" className="product-gallery__scroll" aria-label="Scroll thumbnails right" disabled={edges.end} onClick={() => scrollThumbnails(1)}><ChevronRight size={18} aria-hidden="true" /></button>
    </div> : null}
    {previewOpen && !minimalPreview ? <ProductMediaLightbox items={items} title={title} index={active} close={() => setPreviewOpen(false)} onView={choose} /> : null}
  </div>;
}
