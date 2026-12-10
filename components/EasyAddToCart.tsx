"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { designRequestBody } from "@/lib/design-payload";
import { addToCart } from "@/lib/store";
import { animateAddToBag } from "@/lib/cart-animation";
import { easyOrderPreview, easyOrderPreviewFromLoadedImage } from "@/lib/easy-order-preview";
import type { EasyCustomState } from "./EasyCustomProductState";

type Saved = { id: string; revision: number; previewUrl: string; previewReady: boolean; specificationTitle?: string };
export function EasyAddToCart({ state, disabled = false }: { state: EasyCustomState; disabled?: boolean }) {
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const saved = useRef<{ key: string; snapshot: Saved } | null>(null);
  const [failure, setFailure] = useState("");
  const [addedKey, setAddedKey] = useState("");
  const key = `${state.variantId}:${state.modelVariantId ?? ""}:${state.revision}:${state.preview?.viewId ?? ""}`;
  const ready = Boolean(state.context?.capabilities?.editable && state.preview && !state.loading && !state.error && !state.pendingChanges && !state.moving && !disabled);
  async function add() {
    if (!ready || busy.current || !state.context || !state.preview) return;
    busy.current = true; state.setCartPending(true); setFailure("");
    try {
      let snapshot = saved.current?.key === key ? saved.current.snapshot : null;
      if (!snapshot) {
        const context = state.context;
        const upload = await designRequestBody({ productId: context.store.productId, variantId: state.variantId,
          workId: context.workId, workRevision: context.revision, modelId: context.modelId, modelVersion: context.modelVersion,
          modelVariantId: state.modelVariantId, designData: state.designData, viewId: state.preview.viewId });
        const response = await fetch("/api/store/easy-customizations", { method: "POST", credentials: "same-origin",
          headers: { ...upload.headers, "x-printine-request": "1" }, body: upload.body });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not save your design.");
        if (!/^ec_[a-f0-9-]{36}$/.test(result.id) || result.revision !== 1 || result.previewUrl !== `/api/store/easy-customizations/${result.id}/preview`) throw new Error("The saved design response is invalid.");
        snapshot = result as Saved; saved.current = { key, snapshot };
      }
      if (!snapshot.previewReady) {
        // Unchanged designs reuse the approved product image; never render merely to add to bag.
        let blob = state.preview.blob ?? (state.preview.url ? await easyOrderPreviewFromLoadedImage(state.preview.url) : null);
        if (!blob && state.preview.url) {
          const original = await fetch(state.preview.url, { credentials: "same-origin" });
          if (!original.ok) throw new Error("Could not load the original preview.");
          blob = await original.blob();
        }
        if (!blob) throw new Error("The current preview is unavailable.");
        blob = await easyOrderPreview(blob);
        const response = await fetch(snapshot.previewUrl, { method: "POST", credentials: "same-origin",
          headers: { "Content-Type": blob.type || "image/png", "x-printine-request": "1" }, body: blob });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not save the current preview.");
        snapshot.previewReady = true;
      }
      await addToCart({ productId: state.context.store.productId, variantId: state.variantId, quantity: 1,
        personalizationMode: "easy_customize", designSessionId: snapshot.id, designReference: String(snapshot.revision), previewUrl: snapshot.previewUrl,
        specificationTitle: snapshot.specificationTitle }, true);
      setAddedKey(key);
      animateAddToBag(addButton.current);
    } catch (cause) { setFailure(cause instanceof Error ? cause.message : "Could not add this design to your cart."); }
    finally { busy.current = false; state.setCartPending(false); }
  }
  return <div className="easy-custom-product__purchase">
    <button ref={addButton} type="button" className="printine-customize__button" disabled={!ready || state.cartPending}
      aria-busy={state.cartPending} onClick={() => void add()}>
      {state.cartPending ? <><span className="add-to-bag-spinner" aria-hidden="true" />Adding…</> : "Add to bag"}
    </button>
    {failure ? <p className="err" role="alert">{failure}</p> : null}
    {addedKey === key ? <p role="status">Added to your bag. <Link href="/cart">View bag →</Link></p> : null}
  </div>;
}
