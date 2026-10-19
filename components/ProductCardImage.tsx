"use client";

import Image from "next/image";
import { useState } from "react";

export function ProductCardImage({ src, placeholder }: { src: string; placeholder: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  return <>
    {state === "loading" ? <span className="product-card-image-loading skeleton" aria-hidden="true" /> : null}
    {state === "failed" ? <span className="printine-store-placeholder" aria-hidden="true">{placeholder}</span> :
      <Image src={src} alt="" fill unoptimized onLoad={() => setState("loaded")} onError={() => setState("failed")} />}
  </>;
}
