"use client";

import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { ModelDisplayAttribute, ModelPresentation } from "@/lib/model-presentation";
import { modelAttributePresets } from "@/lib/model-attributes";
import type { ModelDetails } from "@/lib/server/model-details";
import type { StoreProduct } from "@/lib/server/products";

type Draft = ModelPresentation<number | string | null>;
type ModelProps = {
  product: StoreProduct;
  value: Draft | null;
  onChange: Dispatch<SetStateAction<Draft | null>>;
  onDetailsChange: (details: ModelDetails | null) => void;
  onDetailsError: (error: string) => void;
  onAttributesPreset: Dispatch<SetStateAction<ModelDisplayAttribute[] | null>>;
};
type AttributesProps = {
  sourceKind: StoreProduct["sourceKind"];
  value: ModelDisplayAttribute[] | null;
  onChange: Dispatch<SetStateAction<ModelDisplayAttribute[] | null>>;
  sourceDetails: ModelDetails | null;
  onSave: () => Promise<boolean>;
  busy: boolean;
  saveError: string;
};

export function presetFromPrintine(details: ModelDetails | null, variants: StoreProduct["variants"]): Draft {
  const sourceVariants = new Map(details?.variants.map((item) => [item.id, item]) ?? []);
  return {
    sizeChart: variants.map((variant) => {
      const packaging = variant.sourceVariantId ? sourceVariants.get(variant.sourceVariantId)?.packaging : null;
      return {
        variantId: variant.id,
        lengthCm: packaging?.lengthCm ?? null,
        widthCm: packaging?.widthCm ?? null,
        heightCm: packaging?.heightCm ?? null,
        weightGrams: packaging?.weightGrams ?? null,
        volumeCm3: packaging?.volumeCm3 ?? null,
      };
    }),
    productionDaysMin: details?.productionDaysMin ?? null,
    productionDaysMax: details?.productionDaysMax ?? null,
    ...(details?.scope === "design_model_reference" ? { sourceReference: { kind: details.scope, modelId: details.modelId, publishedVersion: details.publishedVersion, fetchedAt: details.fetchedAt } } : {}),
  };
}

export function ProductModelDetails({ product, value, onChange, onDetailsChange, onDetailsError, onAttributesPreset }: ModelProps) {
  const [details, setDetails] = useState<ModelDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    onDetailsError("");
    adminRequest<{ details: ModelDetails }>(`/products/${product.id}/model-details`)
      .then((result) => {
        if (!current) return;
        setDetails(result.details);
        onDetailsChange(result.details);
        onAttributesPreset((draft) => draft ?? modelAttributePresets(result.details));
        setError("");
        onDetailsError("");
        setLoading(false);
        onChange((draft) => draft ? {
          ...draft,
          ...(draft.productionDaysMin === undefined ? { productionDaysMin: result.details.productionDaysMin } : {}),
          ...(draft.productionDaysMax === undefined ? { productionDaysMax: result.details.productionDaysMax } : {}),
        } : presetFromPrintine(result.details, product.variants));
      })
      .catch((cause) => {
        if (!current) return;
        setDetails(null);
        onDetailsChange(null);
        onAttributesPreset((draft) => draft ?? []);
        onChange((draft) => draft ?? presetFromPrintine(null, product.variants));
        const message = cause instanceof Error ? cause.message : "Model details are unavailable.";
        setError(message);
        onDetailsError(message);
        setLoading(false);
      });
    return () => { current = false; };
  }, [product.id, product.sourceId, product.sourceVersion, retry, onChange, onDetailsChange, onDetailsError, onAttributesPreset, product.variants]);

  const presentation = value ?? presetFromPrintine(details, product.variants);
  function setDay(key: "productionDaysMin" | "productionDaysMax", text: string) {
    onChange({ ...presentation, [key]: text });
  }
  return <div className="box product-model-details">
    <div className="product-model-details__head"><div><h3>Production time</h3><p className="muted">Estimated making time before shipping.</p></div></div>
    {loading ? <p className="muted" role="status">Loading Printine preset…</p> : null}
    {error ? <p className="err" role="alert">{error} Saved store values remain editable.</p> : null}
    {details?.scope === "design_model_reference" ? <p className="muted">Preset from the associated model’s current production estimate. Review it for this design work.</p> : null}
    {(!loading || value !== null) ? <div className="product-model-section product-model-production">
      <div className="product-model-production__fields">
        <label><span>Minimum days</span><input className="input" inputMode="numeric" aria-label="Minimum production days" value={presentation.productionDaysMin ?? ""} placeholder="—" onChange={(event) => setDay("productionDaysMin", event.target.value)} /></label>
        <label><span>Maximum days</span><input className="input" inputMode="numeric" aria-label="Maximum production days" value={presentation.productionDaysMax ?? ""} placeholder="—" onChange={(event) => setDay("productionDaysMax", event.target.value)} /></label>
      </div>
      <p className="muted">Leave blank when unknown. Minimum cannot exceed maximum.</p>
      <div className="product-model-production__actions">{details ? <button className="btn" type="button" onClick={() => onChange({ ...presentation, productionDaysMin: details.productionDaysMin, productionDaysMax: details.productionDaysMax })}>Reset to Printine</button> : null}<button className="btn" type="button" onClick={() => { setLoading(true); setRetry((count) => count + 1); }} disabled={loading}>Refresh source</button></div>
    </div> : null}
  </div>;
}

export function ProductAttributesEditor({ sourceKind, value, onChange, sourceDetails, onSave, busy, saveError }: AttributesProps) {
  const [saveAttempt, setSaveAttempt] = useState<"idle" | "success" | "error">("idle");
  const isModel = sourceKind !== "manual";
  const attributes = value ?? [];
  function changeAttributes(next: ModelDisplayAttribute[]) { setSaveAttempt("idle"); onChange(next); }
  function setAttribute(index: number, patch: Partial<ModelDisplayAttribute>) {
    changeAttributes(attributes.map((item, position) => position === index ? { ...item, ...patch } : item));
  }
  async function saveHere() { setSaveAttempt("idle"); setSaveAttempt(await onSave() ? "success" : "error"); }

  return <div className="box product-attributes-editor">
    <div className="product-model-section__head"><div><h3>Product attributes</h3><p className="muted">{isModel ? "Printine values are presets. Edit the details shown with this shop product." : "Add the details shown with this shop product."}</p></div>{isModel && sourceDetails ? <button className="btn" type="button" onClick={() => changeAttributes(modelAttributePresets(sourceDetails))}>Reset attributes</button> : null}</div>
    {isModel && value === null ? <p className="muted" role="status">Loading Printine attribute presets…</p> : <>
      {attributes.length ? <div className="product-model-attribute-editor">{attributes.map((item, index) => <div className="product-model-attribute-row" key={item.code}><label><span>Name</span><input className="input" aria-label={`Attribute name ${index + 1}`} maxLength={100} value={item.label} onChange={(event) => setAttribute(index, { label: event.target.value })} /></label><label><span>Value</span><input className="input" aria-label={`Attribute value ${index + 1}`} maxLength={500} value={item.value} onChange={(event) => setAttribute(index, { value: event.target.value })} /></label><button className="btn" type="button" aria-label={`Remove attribute ${item.label || index + 1}`} onClick={() => changeAttributes(attributes.filter((_, position) => position !== index))}>Remove</button></div>)}</div> : <p className="muted">No product attributes yet.</p>}
      <button className="btn product-attribute-add" type="button" disabled={attributes.length >= 40} onClick={() => changeAttributes([...attributes, { code: `custom_${crypto.randomUUID()}`, label: "", value: "" }])}>+ Add attribute</button>
    </>}
    {saveAttempt === "success" ? <p className="printine-connection__success" role="status">Product details saved.</p> : null}
    {saveAttempt === "error" ? <p className="err" role="alert">{saveError || "Could not save product."}</p> : null}
    <div className="product-model-save"><span className="muted">Attributes and production time are stored on this shop product.</span><button className="btn primary" type="button" disabled={busy} onClick={saveHere}>{busy ? "Saving…" : "Save product"}</button></div>
  </div>;
}
