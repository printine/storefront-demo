"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import type { BasePlate, DesignerAdapters, DesignerProductInfo, DesignerSaveInput } from "@printine/designer";
import "@printine/designer/styles.css";

const PrintineDesigner = dynamic(() => import("@printine/designer").then((module) => module.PrintineDesigner), { ssr: false });

type Draft = { id: string; revision: number; designReference: Record<string, unknown> };
type ImageResponse = { id: string; url: string };
type ImageList = { items: { id: string; name: string; url: string }[]; page: number; pageSize: number; total: number };

async function responseData<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data as T;
}

export function FullCustomDesigner({ productId, variantId, modelId, basePlate, productInfo, savedInitially = false }: {
  productId: string; variantId: string; modelId: string; basePlate: BasePlate; productInfo: DesignerProductInfo; savedInitially?: boolean;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [navigateAfterSave, setNavigateAfterSave] = useState(false);

  useEffect(() => {
    if (!navigateAfterSave || open) return;
    // The editor removes its beforeunload guard when it unmounts. Only then
    // navigate to clear the preview's separate document.body React root.
    const destination = new URL(window.location.href);
    destination.searchParams.set("saved", "1");
    window.location.replace(destination.toString());
  }, [navigateAfterSave, open]);

  const adapters = useMemo<DesignerAdapters>(() => ({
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

  const start = async () => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/store/customizations", {
        method: "POST", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ productId, variantId }), credentials: "same-origin",
      });
      setDraft(await responseData<Draft>(response));
      setOpen(true);
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "Could not open the editor."); }
    finally { setBusy(false); }
  };

  const save = async (input: DesignerSaveInput) => {
    if (!draft || input.variant_id !== variantId) throw new Error("The selected specification changed. Reopen the editor.");
    setMessage("");
    try {
      const response = await fetch(`/api/store/customizations/${encodeURIComponent(draft.id)}`, {
        method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ baseRevision: draft.revision, variantId, designData: input.design_data,
          backgroundCustomized: input.background_customized, isPartiallyCustomized: input.is_partially_customized }),
      });
      await responseData<Draft>(response);
      setOpen(false);
      setNavigateAfterSave(true);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not save the design.");
      throw cause;
    }
  };

  const designReference = draft?.designReference;
  const initialDesignData = designReference?.design_data && typeof designReference.design_data === "object" && !Array.isArray(designReference.design_data)
    ? designReference.design_data as Record<string, Record<string, unknown>> : {};
  const imageUrl = productInfo.imageUrl ? new URL(productInfo.imageUrl, typeof window === "undefined" ? "http://localhost" : window.location.origin).toString() : null;

  return <>
    <button className="full-custom-page__editor-button" type="button" onClick={start} disabled={busy}>{busy ? "Opening editor…" : savedInitially ? "Continue editing" : "Open design editor"}</button>
    {savedInitially ? <p className="full-custom-page__saved" role="status">Your design draft is saved. You can reopen it and continue editing.</p> : null}
    {message && !open ? <p className="full-custom-page__error" role="alert">{message}</p> : null}
    {open && draft ? <div className="full-custom-page__editor" role="dialog" aria-label="Customize product">
      <PrintineDesigner
        key={`${draft.id}:${draft.revision}`}
        productId={variantId}
        basePlateId={modelId}
        basePlate={basePlate}
        initialDesignData={initialDesignData}
        initialBackgroundCustomized={designReference?.background_customized as never}
        productInfo={{ ...productInfo, imageUrl }}
        adapters={adapters}
        locale="en-US"
        onSave={save}
        onClose={() => setOpen(false)}
        onError={(error) => setMessage(error.message)}
      />
    </div> : null}
    {open && message ? createPortal(<p className="full-custom-page__editor-error" role="alert">{message}</p>, document.body) : null}
  </>;
}
