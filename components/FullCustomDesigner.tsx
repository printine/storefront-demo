"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { BasePlate, DesignerAdapters, DesignerProductInfo, DesignerSaveInput } from "@printine/designer";
import { editorLibraryAdapters } from "@/lib/editor-assets-client";
import { addToCart } from "@/lib/store";
import { designRequestBody } from "@/lib/design-payload";
import { semiRendererView } from "@/lib/semi-renderer-view";
import "@printine/designer/styles.css";

const PrintineDesigner = dynamic(() => import("@printine/designer").then((module) => module.PrintineDesigner), { ssr: false });
const PrintineSemiRenderer = dynamic(() => import("@printine/designer").then((module) => module.PrintineSemiRenderer), { ssr: false });

type Draft = { id: string; revision: number; designReference: Record<string, unknown> };
type ImageResponse = { id: string; url: string };
type ImageList = { items: { id: string; name: string; url: string }[]; page: number; pageSize: number; total: number };
type PreviewResponse = { previewUrl: string };
type RenderJob = { id: string; designData: Record<string, Record<string, unknown>> };
type EditorContext = { modelId: string; basePlate: BasePlate; productInfo: DesignerProductInfo };

async function responseData<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data as T;
}

export function FullCustomDesigner({ productId, variantId, draftId, returnHref }: {
  productId: string; variantId: string; draftId?: string; returnHref: string;
}) {
  const router = useRouter();
  const [editorContext, setEditorContext] = useState<EditorContext | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const assetNotice = "Preset colors are not configured. Use the custom color picker.";
  const [saveStage, setSaveStage] = useState("");
  const [navigateAfterClose, setNavigateAfterClose] = useState<string | null>(null);
  const [renderJob, setRenderJob] = useState<RenderJob | null>(null);
  const renderResult = useRef<{ resolve: (blob: Blob) => void; reject: (error: Error) => void; timer: number } | null>(null);
  const autoStarted = useRef(false);

  useEffect(() => {
    if (!navigateAfterClose || open) return;
    // The editor removes its beforeunload guard when it unmounts. Only then
    // navigate to clear the preview's separate document.body React root.
    window.location.replace(new URL(navigateAfterClose, window.location.origin).toString());
  }, [navigateAfterClose, open]);

  const renderPreview = (designData: Record<string, Record<string, unknown>>) => new Promise<Blob>((resolve, reject) => {
    if (!editorContext?.basePlate.renders[0]) return reject(new Error("A product preview is not available for this design."));
    const timer = window.setTimeout(() => {
      renderResult.current = null;
      setRenderJob(null);
      reject(new Error("The design preview took too long. Please try Done again."));
    }, 60_000);
    renderResult.current = { resolve, reject, timer };
    setRenderJob({ id: crypto.randomUUID(), designData });
  });

  const completeRender = (result: Blob | Error) => {
    const pending = renderResult.current;
    if (!pending) return;
    renderResult.current = null;
    window.clearTimeout(pending.timer);
    setRenderJob(null);
    if (result instanceof Error) pending.reject(result);
    else pending.resolve(result);
  };

  const adapters = useMemo<DesignerAdapters>(() => ({
    library: editorLibraryAdapters(setMessage),
    uploadImage: async ({ file }) => {
      const form = new FormData();
      form.set("image", file);
      const response = await fetch("/api/store/customization-images", {
        method: "POST", headers: { "x-printine-request": "1" }, body: form, credentials: "same-origin",
      });
      const image = await responseData<ImageResponse>(response).catch((cause) => {
        setMessage(cause instanceof Error ? cause.message : "Could not upload the image.");
        throw cause;
      });
      return { id: image.id, url: new URL(image.url, window.location.origin).toString() };
    },
    assets: {
      list: async ({ page, pageSize }) => {
        const response = await fetch(`/api/store/customization-images?page=${page}&pageSize=${pageSize}`, { credentials: "same-origin" });
        const data = await responseData<ImageList>(response);
        return { ...data, items: data.items.map((item) => ({ ...item, url: new URL(item.url, window.location.origin).toString() })) };
      },
    },
  }), []);

  const start = useCallback(async () => {
    setBusy(true); setMessage("");
    try {
      let context = editorContext;
      if (!context) {
        const contextResponse = await fetch(`/api/store/customization-context?productId=${encodeURIComponent(productId)}&variantId=${encodeURIComponent(variantId)}`, {
          credentials: "same-origin", cache: "no-store",
        });
        context = await responseData<EditorContext>(contextResponse);
        setEditorContext(context);
      }
      const response = await fetch("/api/store/customizations", {
        method: "POST", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ productId, variantId, draftId }), credentials: "same-origin",
      });
      setDraft(await responseData<Draft>(response));
      setOpen(true);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not open the editor."); }
    finally { setBusy(false); }
  }, [draftId, editorContext, productId, variantId]);

  useEffect(() => {
    if (autoStarted.current) return;
    autoStarted.current = true;
    void start();
  }, [start]);

  const save = async (input: DesignerSaveInput) => {
    if (!draft || input.variant_id !== variantId) throw new Error("The selected specification changed. Reopen the editor.");
    setMessage("");
    setSaveStage("Preparing your design…");
    try {
      const payload = await designRequestBody({ baseRevision: draft.revision, variantId, designData: input.design_data,
        backgroundCustomized: input.background_customized, isPartiallyCustomized: input.is_partially_customized });
      // The official SDK composes the current cover from its completed preview
      // layers. Persist it directly instead of rebuilding every SVG path.
      const previewPromise = (async (): Promise<{ body: Blob; headers: Record<string, string> }> => {
        const ready = input.previewBlob;
        const blob = ready && ["image/png", "image/webp"].includes(ready.type) && ready.size > 0 && ready.size <= 5 * 1024 * 1024
          ? ready : await renderPreview(input.design_data as Record<string, Record<string, unknown>>);
        return { body: blob, headers: { "Content-Type": blob.type || "image/webp" } };
      })();
      setSaveStage("Saving your design…");
      const draftPromise = fetch(`/api/store/customizations/${encodeURIComponent(draft.id)}?response=summary`, {
        method: "PUT", credentials: "same-origin",
        headers: { ...payload.headers, "x-printine-request": "1" }, body: payload.body,
      }).then(responseData<Pick<Draft, "id" | "revision">>).then(result => {
        setDraft({ ...draft, ...result, designReference: { ...draft.designReference, design_data: input.design_data,
          background_customized: input.background_customized, is_partially_customized: input.is_partially_customized } });
        return result;
      });
      const [savedDraft, previewUpload] = await Promise.all([draftPromise, previewPromise]);
      setSaveStage("Saving your preview…");
      const previewResponse = await fetch(`/api/store/customizations/${encodeURIComponent(savedDraft.id)}/preview?revision=${savedDraft.revision}`, {
        method: "POST", credentials: "same-origin", headers: { ...previewUpload.headers, "x-printine-request": "1" }, body: previewUpload.body,
      });
      const { previewUrl } = await responseData<PreviewResponse>(previewResponse);
      setSaveStage("Updating your bag…");
      await addToCart({ productId, variantId, quantity: 1, personalizationMode: "full_custom",
        designSessionId: savedDraft.id, designReference: String(savedDraft.revision), previewUrl });
      setOpen(false);
      setNavigateAfterClose("/cart");
    } catch (cause) {
      if (renderResult.current) completeRender(new Error("Preview cancelled after a save error."));
      setMessage(cause instanceof Error ? cause.message : "Could not save the design.");
      throw cause;
    } finally { setSaveStage(""); }
  };

  const designReference = draft?.designReference;
  const initialDesignData = designReference?.design_data && typeof designReference.design_data === "object" && !Array.isArray(designReference.design_data)
    ? designReference.design_data as Record<string, Record<string, unknown>> : {};
  const imageUrl = editorContext?.productInfo.imageUrl ? new URL(editorContext.productInfo.imageUrl, typeof window === "undefined" ? "http://localhost" : window.location.origin).toString() : null;
  const close = useCallback(() => {
    // The designer is a dedicated page entered from the product page. Keep it
    // mounted while Next restores the previous history entry so no empty
    // customize-page frame is exposed between confirmation and navigation.
    router.back();
  }, [router]);

  return <>
    {!open && message ? <section className="full-custom-page__launch" aria-live="polite">
      <div className="full-custom-page__launch-card">
        <h1>Could not open the editor</h1>
        <p className="full-custom-page__error">{message}</p>
        <div className="full-custom-page__launch-actions">
          <button type="button" className="full-custom-page__editor-button" onClick={() => void start()} disabled={busy}>{busy ? "Trying again…" : "Try again"}</button>
          <a className="full-custom-page__return" href={returnHref}>Back to product</a>
        </div>
      </div>
    </section> : null}
    {open && draft && editorContext ? <div className="full-custom-page__editor">
      <PrintineDesigner
        key={draft.id}
        productId={variantId}
        assetBaseUrl={window.location.origin}
        basePlateId={editorContext.modelId}
        basePlate={editorContext.basePlate}
        initialDesignData={initialDesignData}
        initialBackgroundCustomized={designReference?.background_customized as never}
        productInfo={{ ...editorContext.productInfo, imageUrl }}
        adapters={adapters}
        locale="en-US"
        onSave={save}
        onClose={close}
        onError={(error) => setMessage(error.message)}
      />
    </div> : null}
    {renderJob && editorContext?.basePlate.renders[0] ? <div className="full-custom-page__render-capture" aria-hidden="true">
      <PrintineSemiRenderer key={renderJob.id} render={semiRendererView(editorContext.basePlate.renders[0])} designData={renderJob.designData}
        onRendered={({ blob }) => completeRender(blob)} onError={completeRender} />
    </div> : null}
    {open && saveStage ? createPortal(<p className="full-custom-page__save-status" role="status" aria-live="polite">{saveStage}</p>, document.body) : null}
    {open && assetNotice && !message && !saveStage ? createPortal(<p className="full-custom-page__save-status" role="status">{assetNotice}</p>, document.body) : null}
    {open && message ? createPortal(<p className="full-custom-page__editor-error" role="alert">{message}</p>, document.body) : null}
  </>;
}
