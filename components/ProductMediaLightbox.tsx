"use client";

import Lightbox, { type Slide } from "yet-another-react-lightbox";
import Counter from "yet-another-react-lightbox/plugins/counter";
import Video from "yet-another-react-lightbox/plugins/video";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/counter.css";
import type { ProductMediaItem } from "@/lib/product-media";

export default function ProductMediaLightbox({ items, title, index, close, onView }: {
  items: ProductMediaItem[]; title: string; index: number;
  close: () => void; onView: (index: number) => void;
}) {
  const poster = items.find(item => item.type === "image")?.url;
  const slides: Slide[] = items.map(item => item.type === "video"
    ? { type: "video", sources: [{ src: item.url, type: item.mime || "video/mp4" }], poster, controls: true, playsInline: true }
    : { src: item.url, alt: `${title} · ${item.name}` });

  return <Lightbox open index={index} close={close} slides={slides}
    plugins={[Counter, Video, Zoom]} on={{ view: ({ index: current }) => onView(current) }}
    controller={{ closeOnBackdropClick: true }} carousel={{ preload: 1 }}
    zoom={{ maxZoomPixelRatio: 3 }} styles={{ container: { backgroundColor: "rgba(20, 24, 19, .96)" } }} />;
}
