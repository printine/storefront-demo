"use client";

import Image from "next/image";
import { useState } from "react";
import { ProductPlaceholder } from "./ProductArtwork";

export function ProductCardImage({ src, title }: { src: string; title: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  return <>
    {state === "loading" ? <span className="product-card-image-loading skeleton" aria-hidden="true" /> : null}
    {state === "failed" ? <ProductPlaceholder title={title} /> :
      <Image className="product-card-photo" src={src} alt="" fill unoptimized onLoad={() => setState("loaded")} onError={() => setState("failed")} />}
  </>;
}
