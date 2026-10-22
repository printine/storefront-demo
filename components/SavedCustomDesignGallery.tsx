"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { BasePlate } from "@printine/pod-editor";
import type { CustomizationPreviewView } from "@/lib/customization-gallery";
import { semiRendererView } from "@/lib/semi-renderer-view";
import { StoreProductGallery } from "./StoreProductGallery";
import { CUSTOMIZATION_PREVIEW_RENDERER_VERSION } from "@/lib/customization-preview-version";

const PrintineSemiRenderer = dynamic(() => import("@printine/pod-editor").then((module) => module.PrintineSemiRenderer), { ssr: false });
const EMPTY_VIEWS: CustomizationPreviewView[] = [];

export type SavedPreview = {
  draftId: string;
  revision: number;
  rendererVersion: string;
  previewUrl: string | null;
  views?: CustomizationPreviewView[];
  designData?: Record<string, Record<string, unknown>>;
  needsRender?: boolean;
};

/** Reuse one SDK renderer; keep its canvas and model-asset caches across angles. */
function SavedDesignViewRender({ render, designData, requestKey, onRendered, onError }: {
  render: BasePlate["renders"][number]; designData: Record<string, Record<string, unknown>>;
  requestKey: string | null;
  onRendered: (blob: Blob) => Promise<void>; onError: (message: string) => void;
}) {
  const handled = useRef<string | null>(null);
  const live = useRef({ requestKey, onError, active: false });
  useLayoutEffect(() => {
    live.current = { requestKey, onError, active: true };
    return () => { live.current.active = false; };
  }, [requestKey, onError]);
  useEffect(() => {
    if (!requestKey) return;
    const timer = window.setTimeout(() => {
      if (live.current.active && live.current.requestKey === requestKey && handled.current !== requestKey) {
        handled.current = requestKey; live.current.onError("This angle took too long to render.");
      }
    }, 60_000);
    return () => window.clearTimeout(timer);
  }, [requestKey]);
  const background = render.render_areas.find(area => area.name === "bg");
  // These are customer-facing previews. Preserve the editable vectors while
  // bounding the final screen image, rather than exporting production artwork.
  const scale = background ? Math.min(0.8, 768 / Math.max(1, background.width, background.height)) : 0.8;
  return <div aria-hidden="true" className="full-custom-page__render-capture">
    <PrintineSemiRenderer render={semiRendererView(render)} designData={designData} scale={scale} colorMode="placement"
      onRendered={({ blob, renderId }) => {
        if (requestKey && live.current.active && live.current.requestKey === requestKey && renderId === render.id && handled.current !== requestKey) {
          handled.current = requestKey; void onRendered(blob);
        }
      }}
      onError={() => {
        if (requestKey && live.current.active && live.current.requestKey === requestKey && handled.current !== requestKey) {
          handled.current = requestKey; onError("Could not render this design angle.");
        }
      }} />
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
  const [savingViews, setSavingViews] = useState<string[]>([]);
  const [unsavedViews, setUnsavedViews] = useState<string[]>([]);
  const [requestedView, setRequestedView] = useState(false);
  const [lastRender, setLastRender] = useState<BasePlate["renders"][number] | null>(null);
  const uploadRetry = useRef(new Map<string, Blob>());
  const localUrls = useRef<string[]>([]);
  const uploads = useRef<AbortController | null>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    uploads.current = controller;
    const urls = localUrls.current;
    return () => { active.current = false; controller.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, []);

  useEffect(() => { if (!loading) onPreviewChange?.(saved); }, [loading, saved, onPreviewChange]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/store/customization-preview?response=summary&productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}${draftId ? `&draftId=${encodeURIComponent(draftId)}` : ""}${reuseFromDraftId ? `&reuseFromDraftId=${encodeURIComponent(reuseFromDraftId)}` : ""}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Could not load your saved design preview.");
      const data = await response.json() as SavedPreview & { reusableDraftId?: string };
      if (data.draftId && data.rendererVersion !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION)
        throw new Error("The preview renderer changed. Reload the product before generating another view.");
      if (!data.reusableDraftId || controller.signal.aborted) return data;
      const reuse = await fetch("/api/store/customizations?response=summary", {
        method: "POST", credentials: "same-origin", signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ productId, variantId, reuseFromDraftId: data.reusableDraftId }),
      });
      const result = await reuse.json() as { preview?: SavedPreview; error?: string };
      if (!reuse.ok || !result.preview) throw new Error(result.error || "Could not reuse your design for this specification.");
      if (result.preview.rendererVersion !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION)
        throw new Error("The preview renderer changed. Reload the product before generating another view.");
      return result.preview;
    }).then((data) => {
      if (controller.signal.aborted) return;
      setSaved(data.draftId ? data : null);
    }).catch((cause) => {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Could not load your saved design preview.");
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [productId, variantId, draftId, reuseFromDraftId, onPreviewChange]);

  const views = saved?.views ?? EMPTY_VIEWS;
  const completed = views.filter(view => view.previewUrl);
  const previewImages = completed.length ? completed.map(view => view.previewUrl!) : saved?.previewUrl ? [saved.previewUrl] : [];
  const previewNames = completed.length ? completed.map(view => `${title} · your design · ${view.name}`) : [`${title} · your saved design`];
  const nextView = views.find(view => !view.previewUrl);
  // Entry and size changes use saved images immediately. Generate only one
  // additional angle when requested (or a first cover for a legacy draft).
  const pending = (saved?.needsRender || saved?.designData) && (requestedView || !previewImages.length)
    && nextView && !failedViews.includes(nextView.viewId) ? nextView : undefined;
  const needsRender = Boolean(pending);
  const render = pending && renderPlate?.renders.find(view => view.id === pending.renderId);
  const retainedRender = render || lastRender;
  const unavailableMessage = saved && !previewImages.length && !saved.designData && !saved.needsRender
    ? "Saved design preview is unavailable. Reopen the editor and select Done again." : "";

  const needsDesignData = needsRender && !saved?.designData;
  const savedDraftId = saved?.draftId;
  const savedRevision = saved?.revision;
  const savedRendererVersion = saved?.rendererVersion;
  useEffect(() => {
    if (!needsDesignData || !savedDraftId) return;
    const controller = new AbortController();
    // Load the large editable document only after the saved images can paint.
    // The model context loads in parallel, rather than after this download.
    fetch(`/api/store/customization-preview?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}&draftId=${encodeURIComponent(savedDraftId)}`, {
      credentials: "same-origin", cache: "no-store", signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("Could not load your design for the remaining angles.");
      const data = await response.json() as SavedPreview;
      if (data.draftId !== savedDraftId || data.revision !== savedRevision || data.rendererVersion !== savedRendererVersion)
        throw new Error("This design changed. Reload the product to view its current previews.");
      if (!data.designData && !data.views?.every(view => view.previewUrl))
        throw new Error("Could not load your design for the remaining angles.");
      if (!controller.signal.aborted) setSaved(current => current && current.draftId === savedDraftId && current.revision === savedRevision && current.rendererVersion === savedRendererVersion
        ? data.designData ? { ...current, designData: data.designData } : data : current);
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load your saved design."); });
    return () => controller.abort();
  }, [needsDesignData, savedDraftId, savedRevision, savedRendererVersion, productId, variantId, attempt]);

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
    setRequestedView(false);
    setError(message);
  }

  async function uploadPreview(draft: SavedPreview, viewId: string, blob: Blob) {
    setSavingViews(current => [...current, viewId]);
    try {
      const response = await fetch(`/api/store/customizations/${encodeURIComponent(draft.draftId)}/preview?revision=${draft.revision}&viewId=${encodeURIComponent(viewId)}&rendererVersion=${encodeURIComponent(draft.rendererVersion)}`, {
        method: "POST", credentials: "same-origin", body: blob,
        headers: { "Content-Type": blob.type || "image/webp", "x-printine-request": "1" },
        signal: uploads.current?.signal,
      });
      const data = await response.json().catch(() => ({})) as { previewUrl?: string; primaryPreviewUrl?: string; rendererVersion?: string; error?: string };
      if (!response.ok || !data.previewUrl) throw new Error(data.error || "Could not save this design angle.");
      if (data.rendererVersion !== draft.rendererVersion) throw new Error("The preview renderer changed. Reload the product before generating another view.");
      if (!active.current) return;
      uploadRetry.current.delete(viewId);
      setUnsavedViews(current => current.filter(id => id !== viewId));
      setSaved(current => current && current.draftId === draft.draftId && current.revision === draft.revision && current.rendererVersion === draft.rendererVersion ? {
        ...current, previewUrl: data.primaryPreviewUrl || current.previewUrl,
        views: current.views?.map(view => view.viewId === viewId ? { ...view, previewUrl: data.previewUrl! } : view)
      } : current);
    } catch (cause) {
      if (active.current) {
        uploadRetry.current.set(viewId, blob);
        setUnsavedViews(current => current.includes(viewId) ? current : [...current, viewId]);
        setError(cause instanceof Error ? cause.message : "Could not save this design angle.");
      }
    } finally { if (active.current) setSavingViews(current => current.filter(id => id !== viewId)); }
  }

  async function storeRenderedPreview(blob: Blob) {
    if (!saved || !pending || !active.current || saved.rendererVersion !== CUSTOMIZATION_PREVIEW_RENDERER_VERSION) return;
    const url = URL.createObjectURL(blob);
    localUrls.current.push(url);
    setRequestedView(false);
    setLastRender(render || null);
    setSaved(current => {
      if (!current || current.draftId !== saved.draftId || current.revision !== saved.revision || current.rendererVersion !== saved.rendererVersion) return current;
      const nextViews = current.views?.map(view => view.viewId === pending.viewId ? { ...view, previewUrl: url } : view);
      const complete = nextViews?.every(view => view.previewUrl);
      return { ...current, views: nextViews, ...(complete ? { designData: undefined, needsRender: false } : {}) };
    });
    // Show immediately; saving does not block browsing or another requested view.
    await uploadPreview(saved, pending.viewId, blob);
  }

  function retryMissing() {
    if (failedViews.length || pending) {
      setRequestedView(true);
      setAttempt(value => value + 1);
    }
    setFailedViews([]); setError("");
    if (saved) for (const [viewId, blob] of uploadRetry.current) {
      if (!savingViews.includes(viewId)) void uploadPreview(saved, viewId, blob);
    }
  }

  function loadNextView() { setError(""); setFailedViews([]); setRequestedView(true); }

  const statusText = pending ? "Loading another view…"
    : savingViews.length ? "Saving preview…"
      : unsavedViews.length ? `${completed.length} views ready · ${unsavedViews.length} not saved`
        : `${completed.length || (saved?.previewUrl ? 1 : 0)} design views ready`;

  return <div>
    {previewImages.length ? <StoreProductGallery images={previewImages} altTexts={previewNames} title={`${title} · your design`} />
      : loading || saved || error ? <div className="printine-store-detail__image" role={error || unavailableMessage ? "alert" : "status"} aria-live="polite">{error || unavailableMessage || "Preparing your design previews…"}</div>
        : <StoreProductGallery images={images} altTexts={altTexts} media={media} title={title} />}
    {saved && views.length > 1 ? <div className="saved-design-gallery-status">
      <span role="status" aria-live="polite">{statusText}</span>
      {nextView && saved.needsRender && !error ? <button type="button" disabled={Boolean(pending)} onClick={loadNextView}>Load another view</button> : null}
      {error ? <><p role="alert">{error}</p><button type="button" onClick={retryMissing}>Retry preview</button></> : null}
    </div> : error && previewImages.length ? <p role="alert">{error}</p> : null}
    {saved?.designData && retainedRender ? <SavedDesignViewRender key={`${saved.draftId}:${saved.revision}:${saved.rendererVersion}:${attempt}`}
      render={retainedRender} designData={saved.designData}
      requestKey={pending && render ? JSON.stringify([saved.draftId, saved.revision, saved.rendererVersion, pending.viewId, render.id, attempt]) : null}
      onRendered={storeRenderedPreview} onError={failed} /> : null}
  </div>;
}
