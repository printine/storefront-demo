"use client";

import type { SourceSpecification, EasyModelVariant } from "@/lib/easy-product-details";
import type { ProductOption } from "@/lib/types";
import { useEasyCustomProduct } from "./EasyCustomProductState";
import { EasyConfiguredProductOptions } from "./EasyConfiguredProductOptions";

export type EasyCustomProductOptionsProps = {
  variants: { id: string; title: string; priceCents: number; optionValues?: Record<string, string> }[]; initialVariantId?: string;
  options?: ProductOption[]; modelVariants?: EasyModelVariant[];
  specifications?: SourceSpecification[]; contextAvailable?: boolean;
  productId?: string; workId?: string; workRevision?: number; modelId?: string; modelVersion?: number;
};

export function EasyCustomProductOptions(props: EasyCustomProductOptionsProps) {
  const state = useEasyCustomProduct();
  return state ? <EasyConfiguredProductOptions {...props} state={state} />
    : <p role="status">Personalization data is unavailable for this design.</p>;
}
