"use client";

import { useId, useRef, useState } from "react";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "@/lib/customization-images";
import { validateEasyCustomization, type EasyCustomizationField, type EasyCustomizationValue, type EasyCustomizationValues } from "@/lib/easy-customization";

type Variant = { id: string; title: string; priceCents: number };

/** Product-detail controls, not the full Fabric editor and not a synthetic preview. */
export function EasyCustomProductOptions({ fields, variants, initialVariantId }: {
  fields: EasyCustomizationField[]; variants: Variant[]; initialVariantId?: string;
}) {
  const [variantId, setVariantId] = useState(() => variants.find((item) => item.id === initialVariantId)?.id ?? variants[0]?.id ?? "");
  const [valuesByVariant, setValuesByVariant] = useState<Record<string, EasyCustomizationValues>>({});
  const [pendingId, setPendingId] = useState("");
  const [error, setError] = useState("");
  const uploadPending = useRef(false);
  const prefix = useId();
  const selected = variants.find((item) => item.id === variantId);
  const values = valuesByVariant[variantId] ?? {};
  if (!selected) return <p role="status">No specification is currently available.</p>;

  function patch(id: string, changes: EasyCustomizationValue) {
    setValuesByVariant((previous) => {
      const current = previous[variantId] ?? {};
      return { ...previous, [variantId]: { ...current, [id]: { ...current[id], ...changes } } };
    });
    setError("");
  }

  async function replaceImage(field: EasyCustomizationField, file: File | undefined) {
    if (!file || !field.permissions.replace || uploadPending.current) return;
    if (!file.size || file.size > MAX_CUSTOMIZATION_IMAGE_BYTES || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG, or WebP image, 10 MB or smaller."); return;
    }
    uploadPending.current = true;
    setPendingId(field.id); setError("");
    try {
      const body = new FormData(); body.set("image", file);
      const response = await fetch("/api/store/customization-images", {
        method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body,
      });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || "Could not upload your photo. Please try again.");
      const url = new URL(result.url, window.location.origin);
      if (url.origin !== window.location.origin || !/^\/api\/store\/customization-images\/[a-f0-9-]{36}$/.test(url.pathname)) throw new Error("The upload returned an invalid image URL.");
      patch(field.id, { imageUrl: url.href, imageName: file.name });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not upload your photo."); }
    finally { uploadPending.current = false; setPendingId(""); }
  }

  function reset() {
    setValuesByVariant((previous) => ({ ...previous, [variantId]: {} })); setError("");
  }

  return <section className="easy-custom-product" aria-label="Easy Customize">
    <p className="printine-store-detail__price">${(selected.priceCents / 100).toFixed(2)}</p>
    <div className="printine-customize__option">
      <div className="printine-customize__label"><strong>Specification</strong></div>
      <div className="printine-customize__values">{variants.map((variant) => <button key={variant.id} type="button"
        aria-pressed={variant.id === variantId} className={variant.id === variantId ? "is-selected" : ""}
        disabled={Boolean(pendingId)} onClick={() => { setVariantId(variant.id); setError(""); }}>{variant.title}</button>)}</div>
    </div>
    <header className="easy-custom-product__heading"><h2>Personalize this design</h2><span>Easy Customize</span></header>
    <div className="easy-custom-product__panel">
      <span className="easy-custom-product__free">Free Personalization</span>
      {!fields.length ? <p role="status">No personalization options.</p> : fields.map((field, index) => {
        const value = values[field.id] ?? {};
        const inputId = `${prefix}-field-${index}`;
        return <div className="easy-custom-product__field" key={field.id}>
          <div className="easy-custom-product__label">{field.permissions.edit || field.permissions.replace
            ? <label htmlFor={inputId}>{field.label}</label> : <strong>{field.label}</strong>}
            {field.type === "text" && field.permissions.edit ? <span aria-live="off">{value.text?.length ?? 0}/{field.maxLength}</span> : null}
            {field.type === "text" && !field.permissions.edit ? <span>Locked</span> : null}
          </div>
          {field.type === "text" ? <>
            {field.permissions.edit ? <textarea id={inputId} rows={2} maxLength={field.maxLength} value={value.text ?? ""}
              placeholder="Enter your text" onChange={(event) => patch(field.id, { text: event.target.value })} /> : null}
            {field.permissions.color ? <div className="easy-custom-product__color">
              <span>Text color</span>
              <label className="easy-custom-product__color-picker" htmlFor={`${inputId}-color`}>
                <span className={`easy-custom-product__color-swatch${value.color ? "" : " is-unset"}`}
                  style={value.color ? { backgroundColor: value.color } : undefined} aria-hidden="true" />
                <span className="easy-custom-product__color-value">{value.color?.toUpperCase() ?? "Choose color"}</span>
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <input id={`${inputId}-color`} type="color" aria-label={`${field.label}: text color`}
                  value={value.color ?? "#000000"} onChange={(event) => patch(field.id, { color: event.target.value })} />
              </label>
            </div> : null}
          </> : <div className="easy-custom-product__photo">
            {value.imageUrl ? <img src={value.imageUrl} alt={value.imageName ?? field.label} width={56} height={56} loading="eager" /> : <span className="easy-custom-product__photo-placeholder" aria-hidden="true">Photo</span>}
            {value.imageName ? <span>{value.imageName}</span> : null}
            {field.permissions.replace ? <label className="easy-custom-product__replace" htmlFor={inputId}>{pendingId === field.id ? "Uploading…" : "Replace"}
              <input id={inputId} type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(pendingId)} onChange={(event) => {
                const file = event.target.files?.[0]; event.target.value = ""; void replaceImage(field, file);
              }} /></label> : <span className="easy-custom-product__muted">Locked</span>}
          </div>}
        </div>;
      })}
      {Object.keys(values).length ? <button className="easy-custom-product__reset" type="button" onClick={reset} disabled={Boolean(pendingId)}>Reset this specification</button> : null}
    </div>
    {error || validateEasyCustomization(fields, values) ? <p className="err" role="alert">{error || validateEasyCustomization(fields, values)}</p> : null}
    <p className="easy-custom-product__notice" role="status">Preview unavailable. Changes are not saved.</p>
  </section>;
}
