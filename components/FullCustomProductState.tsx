"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { ProductOption, StoreVariant } from "@/lib/server/products";
import { SavedCustomDesignGallery, type SavedPreview } from "./SavedCustomDesignGallery";
import { matchingSpecificationVariant } from "./ProductSpecificationPicker";

export type PricedCustomVariant = Pick<StoreVariant, "id" | "title" | "optionValues"> & { priceCents: number };

type ProductState = {
  productId: string;
  options: ProductOption[];
  variants: PricedCustomVariant[];
  selected: PricedCustomVariant;
  saved: SavedPreview | null;
  loadingPreview: boolean;
  autoEdit: boolean;
  preferredDraftId?: string;
  reuseFromDraftId?: string;
  choose: (name: string, value: string) => void;
  chooseVariant: (id: string) => void;
  previewLoaded: (preview: SavedPreview | null) => void;
};

const Context = createContext<ProductState | null>(null);

export function useFullCustomProduct() {
  const context = useContext(Context);
  if (!context) throw new Error("Full Custom product controls require product state.");
  return context;
}

export function FullCustomProductState({ productId, options, variants, initialVariantId, initialDraftId, autoEdit, children }: {
  productId: string; options: ProductOption[]; variants: PricedCustomVariant[];
  initialVariantId?: string; initialDraftId?: string; autoEdit?: boolean; children: ReactNode;
}) {
  const [variantId, setVariantId] = useState(initialVariantId && variants.some((item) => item.id === initialVariantId) ? initialVariantId : variants[0]?.id ?? "");
  const [saved, setSaved] = useState<SavedPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [shouldAutoEdit, setShouldAutoEdit] = useState(Boolean(autoEdit));
  const [preferredDraftId, setPreferredDraftId] = useState(initialDraftId);
  const [reuseFromDraftId, setReuseFromDraftId] = useState<string>();
  const selected = variants.find((item) => item.id === variantId) ?? variants[0];

  const previewLoaded = useCallback((preview: SavedPreview | null) => {
    setSaved(preview);
    setLoadingPreview(false);
  }, []);

  if (!selected) return <p className="muted">This product is not available yet.</p>;

  const chooseVariant = (id: string) => {
    const matching = variants.find(variant => variant.id === id);
    if (!matching || matching.id === selected.id) return;
    setVariantId(matching.id);
    setReuseFromDraftId(saved?.draftId || reuseFromDraftId);
    setSaved(null);
    setLoadingPreview(true);
    setShouldAutoEdit(false);
    setPreferredDraftId(undefined);
  };
  const choose = (name: string, value: string) => {
    const matching = matchingSpecificationVariant(variants, options, selected, name, value);
    if (matching) chooseVariant(matching.id);
  };

  return <Context.Provider value={{ productId, options, variants, selected, saved, loadingPreview, autoEdit: shouldAutoEdit, preferredDraftId, reuseFromDraftId, choose, chooseVariant, previewLoaded }}>{children}</Context.Provider>;
}

export function FullCustomProductGallery({ images, title, altTexts, media }: { images: string[]; title: string; altTexts?: string[]; media?: import("@/lib/product-media").ProductMediaItem[] }) {
  const { productId, selected, preferredDraftId, reuseFromDraftId, previewLoaded } = useFullCustomProduct();
  return <SavedCustomDesignGallery key={selected.id} images={images} altTexts={altTexts} media={media} title={title} productId={productId} variantId={selected.id} draftId={preferredDraftId} reuseFromDraftId={reuseFromDraftId} basePlate={null} onPreviewChange={previewLoaded} />;
}
