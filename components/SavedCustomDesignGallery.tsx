"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { BasePlate } from "@printine/designer";
import type { CustomizationPreviewView } from "@/lib/customization-gallery";
import { semiRendererView } from "@/lib/semi-renderer-view";
import { StoreProductGallery } from "./StoreProductGallery";

const PrintineSemiRenderer = dynamic(() => import("@printine/designer").then((module) => module.PrintineSemiRenderer), { ssr: false });
const EMPTY_VIEWS: CustomizationPreviewView[] = [];

export type SavedPreview = {
  draftId: string;
  revision: number;
  previewUrl: string | null;
  views?: CustomizationPreviewView[];
  designData?: Record<string, Record<string, unknown>>;
};

/** Mount one renderer at a time, releasing its canvas before the next angle. */
function SavedDesignViewRender({ render, designData, onRendered, onError }: {
  render: BasePlate["renders"][number]; designData: Record<string, Record<string, unknown>>;
  onRendered: (blob: Blob) => Promise<void>; onError: (message: string) => void;
}) {
  const started = useRef(false);
  const handlers = useRef({ onRendered, onError });
  useEffect(() => { handlers.current = { onRendered, onError }; }, [onRendered, onError]);
  useEffect(() => {
    const timer = window.setTimeout(() => { if (!started.current) handlers.current.onError("This angle took too long to render."); }, 60_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <div aria-hidden="true" className="full-custom-page__render-capture">
    <PrintineSemiRenderer render={semiRendererView(render)} designData={designData}
      onRendered={({ blob }) => { if (!started.current) { started.current = true; void handlers.current.onRendered(blob); } }}
      onError={() => { if (!started.current) { started.current = true; handlers.current.onError("Could not render this design angle."); } }} />
  </div>;
}

export function SavedCustomDesignGallery({ images, altTexts = [], title, productId, variantId, draftId, reuseFromDraftId, basePlate, onPreviewChange, media }: {
  images: string[]; altTexts?: string[]; title: string; productId: string; variantId: string; basePlate: BasePlate | null;
  draftId?: string;
  reuseFromDraftId?: string;
  media?: import("@/lib/product-media").ProductMediaItem[];
  onPreviewChange?: (preview: SavedPreview | null) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<SavedPreview | null>(null);
  const [error, setError] = useState("");
  const [renderPlate, setRenderPlate] = useState<BasePlate | null>(basePlate);
  const [failedViews, setFailedViews] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/store/customization-preview?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}${draftId ? `&draftId=${encodeURIComponent(draftId)}` : ""}${reuseFromDraftId ? `&reuseFromDraftId=${encodeURIComponent(reuseFromDraftId)}` : ""}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load your saved design preview.");
      const data = await response.json() as SavedPreview & { reusableDraftId?: string };
      if (!data.reusableDraftId || controller.signal.aborted) return data;
      const reuse = await fetch("/api/store/customizations", {
        method: "POST", credentials: "same-origin", signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ productId, variantId, reuseFromDraftId: data.reusableDraftId }),
      });
      const result = await reuse.json() as { preview?: SavedPreview; error?: string };
      if (!reuse.ok || !result.preview) throw new Error(result.error || "Could not reuse your design for this specification.");
      return result.preview;
    }).then((data) => {
      if (controller.signal.aborted) return;
      setSaved(data.draftId ? data : null);
      onPreviewChange?.(data.draftId ? data : null);
    }).catch((cause) => {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Could not load your saved design preview.");
        onPreviewChange?.(null);
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [productId, variantId, draftId, reuseFromDraftId, onPreviewChange]);

  const views = saved?.views ?? EMPTY_VIEWS;
  const pending = saved?.designData ? views.find(view => !view.previewUrl && !failedViews.includes(view.viewId)) : undefined;
  const needsRender = Boolean(pending);
  const render = pending && renderPlate?.renders.find(view => view.id === pending.renderId);
  const completed = views.filter(view => view.previewUrl);
  const previewImages = completed.length ? completed.map(view => view.previewUrl!) : saved?.previewUrl ? [saved.previewUrl] : [];
  const previewNames = completed.length ? completed.map(view => `${title} · your design · ${view.name}`) : [`${title} · your saved design`];
  const unavailableMessage = saved && !previewImages.length && !saved.designData
    ? "Saved design preview is unavailable. Reopen the editor and select Done again." : "";

  useEffect(() => {
    if (!needsRender || renderPlate) return;
    const controller = new AbortController();
    fetch(`/api/store/customization-context?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load this product's design angles.");
      return response.json() as Promise<{ basePlate: BasePlate }>;
    }).then(data => {
      if (views.some(view => !data.basePlate.renders.some(render => render.id === view.renderId))) throw new Error("These design angles are no longer available for this Model version.");
      if (!controller.signal.aborted) { setRenderPlate(data.basePlate); setError(""); }
    })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the design angles."); });
    return () => controller.abort();
  }, [needsRender, renderPlate, productId, variantId, attempt, views]);

  function failed(message: string) {
    if (!pending || !active.current) return;
    setFailedViews(current => [...current, pending.viewId]);
    setError(message);
  }

  async function storeRenderedPreview(blob: Blob) {
    if (!saved || !pending) return;
    try {
      const response = await fetch(`/api/store/customizations/${encodeURIComponent(saved.draftId)}/preview?revision=${saved.revision}&viewId=${encodeURIComponent(pending.viewId)}`, {
        method: "POST", credentials: "same-origin", body: blob,
        headers: { "Content-Type": blob.type || "image/webp", "x-printine-request": "1" },
      });
      const data = await response.json().catch(() => ({})) as { previewUrl?: string; primaryPreviewUrl?: string; error?: string };
      if (!response.ok || !data.previewUrl) throw new Error(data.error || "Could not save this design angle.");
      if (!active.current) return;
      const next = { ...saved, previewUrl: data.primaryPreviewUrl || saved.previewUrl,
        views: views.map(view => view.viewId === pending.viewId ? { ...view, previewUrl: data.previewUrl! } : view) };
      setSaved(next);
      onPreviewChange?.(next);
    } catch (cause) { failed(cause instanceof Error ? cause.message : "Could not save this design angle."); }
  }

  return <div>
    {previewImages.length ? <StoreProductGallery images={previewImages} altTexts={previewNames} title={`${title} · your design`} />
      : loading || saved || error ? <div className="printine-store-detail__image" role={error || unavailableMessage ? "alert" : "status"} aria-live="polite">{error || unavailableMessage || "Preparing your design previews…"}</div>
      : <StoreProductGallery images={images} altTexts={altTexts} media={media} title={title} />}
    {saved && views.length > 1 ? <div className="saved-design-gallery-status">
      <span role="status" aria-live="polite">{pending ? `Preparing your design angles… ${completed.length} of ${views.length} ready` : `${completed.length} of ${views.length} design angles ready`}</span>
      {error ? <><p role="alert">{error}</p><button type="button" onClick={() => { setFailedViews([]); setError(""); setAttempt(value => value + 1); }}>Retry missing angles</button></> : null}
    </div> : error && previewImages.length ? <p role="alert">{error}</p> : null}
    {saved?.designData && pending && render ? <SavedDesignViewRender key={`${saved.draftId}:${saved.revision}:${pending.viewId}:${attempt}`}
      render={render} designData={saved.designData} onRendered={storeRenderedPreview} onError={failed} /> : null}
  </div>;
}
