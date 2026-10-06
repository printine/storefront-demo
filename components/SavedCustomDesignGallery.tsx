"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { BasePlate } from "@printine/designer";
import { semiRendererView } from "@/lib/semi-renderer-view";
import { StoreProductGallery } from "./StoreProductGallery";

const PrintineSemiRenderer = dynamic(() => import("@printine/designer").then((module) => module.PrintineSemiRenderer), { ssr: false });

export type SavedPreview = {
  draftId: string;
  revision: number;
  previewUrl: string | null;
  designData?: Record<string, Record<string, unknown>>;
};

export function SavedCustomDesignGallery({ images, altTexts = [], title, productId, variantId, draftId, basePlate, onPreviewChange, media }: {
  images: string[]; altTexts?: string[]; title: string; productId: string; variantId: string; basePlate: BasePlate | null;
  draftId?: string;
  media?: import("@/lib/product-media").ProductMediaItem[];
  onPreviewChange?: (preview: SavedPreview | null) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<SavedPreview | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [renderPlate, setRenderPlate] = useState<BasePlate | null>(basePlate);
  const uploadStarted = useRef(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/store/customization-preview?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}${draftId ? `&draftId=${encodeURIComponent(draftId)}` : ""}`, {
      credentials: "same-origin", cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load your saved design preview.");
      return response.json() as Promise<SavedPreview>;
    }).then((data) => {
      if (!active) return;
      setSaved(data.draftId ? data : null);
      setPreviewUrl(data.previewUrl);
      onPreviewChange?.(data.draftId ? data : null);
    }).catch((cause) => {
      if (active) {
        setError(cause instanceof Error ? cause.message : "Could not load your saved design preview.");
        onPreviewChange?.(null);
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productId, variantId, draftId, onPreviewChange]);

  const needsRender = saved?.designData && !saved.previewUrl;
  const render = renderPlate?.renders[0];
  const showUnrenderedDesign = Boolean(needsRender || (saved && !previewUrl));
  const unavailableMessage = saved && !saved.previewUrl && !saved.designData
    ? "Saved design preview is unavailable. Reopen the editor and select Done again." : "";

  useEffect(() => {
    if (!needsRender) return;
    const timeout = window.setTimeout(() => setError("Could not render your saved design. Reopen the editor and select Done again."), 45_000);
    return () => window.clearTimeout(timeout);
  }, [needsRender, saved?.draftId, saved?.revision]);

  useEffect(() => {
    if (!needsRender || renderPlate) return;
    let active = true;
    fetch(`/api/store/customization-context?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}`, {
      credentials: "same-origin", cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load this product view.");
      return response.json() as Promise<{ basePlate: BasePlate }>;
    }).then((data) => { if (active) setRenderPlate(data.basePlate); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load this product view."); });
    return () => { active = false; };
  }, [needsRender, renderPlate, productId, variantId]);

  const storeRenderedPreview = async ({ blob, url }: { blob: Blob; url: string }) => {
    if (!saved || uploadStarted.current) return;
    uploadStarted.current = true;
    setError("");
    setPreviewUrl(url);
    try {
      const response = await fetch(`/api/store/customizations/${encodeURIComponent(saved.draftId)}/preview?revision=${saved.revision}`, {
        method: "POST", credentials: "same-origin", body: blob,
        headers: { "Content-Type": blob.type || "image/webp", "x-printine-request": "1" },
      });
      const data = await response.json().catch(() => ({})) as { previewUrl?: string; error?: string };
      if (!response.ok || !data.previewUrl) throw new Error(data.error || "Could not save the design preview.");
      const persistedUrl = data.previewUrl;
      setPreviewUrl(persistedUrl);
      setSaved((current) => current ? { ...current, previewUrl: persistedUrl } : current);
      onPreviewChange?.({ ...saved, previewUrl: persistedUrl });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the design preview.");
    }
  };

  return <div>
    {previewUrl ? <StoreProductGallery images={[previewUrl]} altTexts={[`${title} · your saved design`]} title={`${title} · your design`} />
      : loading || showUnrenderedDesign || error ? <div className="printine-store-detail__image" role={error || unavailableMessage ? "alert" : "status"} aria-live="polite">{error || unavailableMessage || "Preparing your design preview…"}</div>
      : <StoreProductGallery images={images} altTexts={altTexts} media={media} title={title} />}
    {error && previewUrl ? <p role="alert">{error}</p> : null}
    {needsRender && render ? <div aria-hidden="true" style={{ position: "absolute", left: -10000, top: 0, width: 800, height: 800, opacity: 0, pointerEvents: "none" }}>
      <PrintineSemiRenderer render={semiRendererView(render)} designData={saved.designData!} onRendered={storeRenderedPreview}
        onError={() => setError("Could not render your saved design. Reopen the editor and save it again.")} />
    </div> : null}
  </div>;
}
