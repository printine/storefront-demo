"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { BasePlate, PrintineSemiRendererHandle } from "@printine/pod-editor";
import type { ProductMediaItem } from "@/lib/product-media";
import { easyInteractionView, printableEasyData, type EasyDesignData } from "@/lib/easy-preview";
import { semiRendererView } from "@/lib/semi-renderer-view";
import { EasyPreviewCache, easyPreviewSlot } from "@/lib/easy-preview-cache";
import { useEasyCustomProduct } from "./EasyCustomProductState";
import { StoreProductGallery } from "./StoreProductGallery";
import { EasyPreviewLoading } from "./EasyPreviewLoading";

const Renderer = dynamic(() => import("@printine/pod-editor/semi-renderer").then(module => module.PrintineSemiRenderer), { ssr: false });
const InteractEditor = dynamic(() => import("@printine/pod-editor/semi-renderer").then(module => module.PrintineSemiInteractEditor), { ssr: false });
// Preloading and text fitting use this inert view; composition stays explicitly disabled.
const TEXT_PREPARATION_VIEW: BasePlate["renders"][number] = { id: -1, image: "", render_areas: [] };
const EMPTY_DATA = {};

type PrintMaterial = { defaultPrintColor?: string | null };
function usesDefaultPrintMaterial(view: BasePlate["renders"][number] | undefined, basePlate: BasePlate | undefined) {
  if (!view) return false;
  const renderColor = (view as typeof view & PrintMaterial).defaultPrintColor;
  const inherited = renderColor !== undefined ? renderColor : (basePlate as (BasePlate & PrintMaterial) | undefined)?.defaultPrintColor;
  return view.render_areas.some(area => {
    const own = (area as typeof area & PrintMaterial).defaultPrintColor;
    const color = own !== undefined ? own : inherited;
    return area.design === 1 && typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
  });
}
export function EasyCustomProductGallery({ images, media, title }: { images: string[]; media: ProductMediaItem[]; title: string }) {
  const state = useEasyCustomProduct();
  const connectRenderer = state?.connectRenderer;
  const rendererCallback = useCallback((renderer: PrintineSemiRendererHandle | null) => connectRenderer?.(renderer), [connectRenderer]);
  async function acquireMoveResources(sources: string[]) {
    const renderer = state?.rendererRef.current;
    if (!renderer) throw new Error("The preview resources are not ready.");
    return renderer.acquireResources(sources);
  }
  const [selectedId, setSelectedId] = useState(media[0]?.id ?? "");
  const [previewCache] = useState(() => new EasyPreviewCache());
  const [cacheGeneration, setCacheGeneration] = useState(0);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const assetReady = useCallback((source: string, url: string) => {
    setAssetUrls(previous => previous[source] === url ? previous : { ...previous, [source]: url });
  }, []);
  const context = state?.context;
  const [snapshot, setSnapshot] = useState<{ variantId: string; revision: number; data: EasyDesignData } | null>(null);
  const variantId = state?.variantId;
  const revision = state?.revision;
  const designData = state?.designData;
  const hasDesignChanges = state?.hasDesignChanges === true;
  const moving = Boolean(state?.moving);
  useEffect(() => {
    if (moving || !hasDesignChanges || !context || !variantId || revision === undefined || !designData) return;
    const timer = window.setTimeout(() => setSnapshot({ variantId, revision, data: designData }), revision ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [moving, hasDesignChanges, context, variantId, revision, designData]);
  const ready = snapshot?.variantId === variantId && snapshot?.revision === revision;
  const selected = media.find(item => item.id === selectedId);
  const view = context?.previewViews.find(item => item.viewId === selected?.viewId);
  const slot = view && state ? easyPreviewSlot(state.variantId, state.modelVariantId, view.viewId) : "";
  const key = slot && revision !== undefined ? `${slot}:${revision}` : "";
  const capturePreview = state?.capturePreview;
  const viewId = view?.viewId;
  const original = media.find(item => item.type === "image" && item.viewId === viewId)
    ?? media.find(item => item.type === "image" && context?.previewViews.some(view => view.viewId === item.viewId));
  const captureOriginalPreview = state?.captureOriginalPreview;
  useEffect(() => {
    if (!hasDesignChanges && context && variantId && revision !== undefined && original?.viewId) {
      captureOriginalPreview?.(variantId, revision, original.viewId, original.url);
    }
  }, [hasDesignChanges, context, variantId, revision, original?.viewId, original?.url, captureOriginalPreview]);
  useEffect(() => {
    const blob = revision !== undefined ? previewCache.latest(slot, revision)?.blob : undefined;
    if (blob && variantId && revision !== undefined && viewId) capturePreview?.(variantId, revision, viewId, blob);
    previewCache.touch(slot);
  }, [slot, cacheGeneration, variantId, revision, viewId, capturePreview, previewCache]);
  const target = view && context?.basePlate.renders.find(item => item.id === view.renderId);
  const cached = revision !== undefined ? previewCache.latest(slot, revision) : undefined;
  const job = !moving && hasDesignChanges && ready && target && !cached && !failed[key] ? target : null;
  // The renderer always knows the selected view, including before the first edit,
  // so its layer/overlay/document warm-up is actually prioritized for that view.
  const render = target;
  const renderView = useMemo(() => render ? semiRendererView(render) : null, [render]);
  useEffect(() => {
    if (!job) return;
    const timer = window.setTimeout(() => setFailed(previous => ({ ...previous, [key]: "This view took too long to render." })), 60_000);
    return () => window.clearTimeout(timer);
  }, [job, key]);
  const captureKey = useRef("");
  useEffect(() => {
    captureKey.current = job ? key : "";
    return () => { captureKey.current = ""; };
  }, [job, key]);
  const changed = useCallback((id: string) => {
    captureKey.current = "";
    setAssetUrls({});
    setSelectedId(id);
  }, []);
  // The paused renderer can prepare the selected design before its first edit.
  // Other views load on selection instead of downloading every mask in the background.
  const data = useMemo(() => printableEasyData(snapshot && snapshot.variantId === variantId && hasDesignChanges
    ? snapshot.data : designData ?? {}), [snapshot, variantId, hasDesignChanges, designData]);
  useEffect(() => () => { previewCache.clear(); }, [previewCache]);
  const galleryMedia = media.map(item => {
    const itemSlot = state && item.viewId ? easyPreviewSlot(state.variantId, state.modelVariantId, item.viewId) : "";
    const previous = hasDesignChanges ? previewCache.get(itemSlot) : undefined;
    return previous ? { ...item, url: previous.url } : item;
  });
  const error = state?.error || failed[key];
  const preparing = Boolean(state?.preparingText || state?.pendingChanges);
  const loading = !error && !moving && (preparing || hasDesignChanges && Boolean(job || state?.loading || context && target && !ready));
  const background = render?.render_areas.find(area => area.name === "bg" || area.design === 0);
  const scale = background ? Math.min(1, 600 / Math.max(1, background.width, background.height)) : 0.5;
  const movingArea = state?.moving && context?.basePlate.areas.find(area => area.name === state.moving?.placementId);
  const semiActive = hasDesignChanges;
  const backgroundSource = target?.render_areas.find(area => area.name === "bg" || area.design === 0)?.image;
  // A material-aware preview must not reveal the supplier's dark source while loading.
  // Legacy views can reuse the compositor's Blob without re-fetching the remote background.
  const loadingImage = !usesDefaultPrintMaterial(target, context?.basePlate) && backgroundSource ? assetUrls[backgroundSource] : undefined;
  return <div className="easy-custom-preview" aria-busy={loading}>
    <StoreProductGallery images={images} media={galleryMedia} title={title} onSelectedMediaChange={changed} minimalPreview={semiActive}
      stageOverlay={loading ? <EasyPreviewLoading image={loadingImage} label={preparing ? "Preparing preview" : undefined} /> : undefined} />
    {state?.moving && movingArea ? <div className="easy-custom-preview__interaction">
      <InteractEditor key={`${state.variantId}:${state.moving.placementId}:${state.moving.id}`} viewArea={movingArea}
        viewState={easyInteractionView(state.designData[state.moving.placementId], state.moving)} activeObjectId={state.moving.id} onChange={state.applyMovement}
        acquireResources={acquireMoveResources} />
      <button type="button" className="easy-custom-preview__interaction-close" onClick={() => state.move(null)}>Done</button>
    </div> : null}
    {error ? <div className="easy-custom-preview__error" role="alert">{error} <button type="button" onClick={() => {
      if (state?.error) state.retry(); else {
        setFailed(previous => { const next = { ...previous }; delete next[key]; return next; });
      }
    }}>Retry</button></div> : null}
    {state?.loading || state?.context ? <div className="full-custom-page__render-capture" aria-hidden="true">
      <Renderer ref={rendererCallback} render={renderView ?? TEXT_PREPARATION_VIEW} designData={render ? data : EMPTY_DATA} scale={scale}
        renderer="pixel-map" enabled={Boolean(job)}
        preloadDesignData={state.context ? state.designData : EMPTY_DATA} onAssetReady={assetReady}
        onRendered={({ blob, renderId }) => {
          const current = captureKey.current;
          if (!current || current !== key || renderId !== job?.id || !variantId || revision === undefined || !view) return;
          state.capturePreview(variantId, revision, view.viewId, blob);
          previewCache.set(slot, revision, blob);
          setCacheGeneration(value => value + 1);
        }} onError={() => {
          const current = captureKey.current;
          if (current && current === key && job) {
            setFailed(previous => ({ ...previous, [current]: "Could not render this view." }));
          }
        }} />
    </div> : null}
  </div>;
}
