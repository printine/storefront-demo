"use client";

import { useId, useRef, useState } from "react";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "@/lib/customization-images";
import { easyCustomizationContextUrl } from "@/lib/easy-product-details";
import { approvedEasyBackground, easyBackgroundSettings, easyPickerColor, easyFieldGroups, easyFieldOptions, easyFontChoices, easyTextOptions, type EasyDesignField } from "@/lib/easy-preview";
import { EasyDescriptionPopover } from "./EasyDescriptionPopover";
import { EasyColorInput } from "./EasyColorInput";
import { EasyOptionSelect, easyPreviewFont } from "./EasyOptionSelect";
import { EasyTextInput } from "./EasyTextInput";
import { EasyAddToCart } from "./EasyAddToCart";
import { ProductSpecificationPicker } from "./ProductSpecificationPicker";
import type { EasyCustomState } from "./EasyCustomProductState";
import type { EasyCustomProductOptionsProps } from "./EasyCustomProductOptions";

export function EasyConfiguredProductOptions({ state, variants, options = [], specifications = [], modelVariants = [], productId, workId, workRevision, modelId, modelVersion, contextAvailable }: EasyCustomProductOptionsProps & { state: EasyCustomState }) {
  const prefix = useId();
  const [pendingId, setPendingId] = useState("");
  const [error, setError] = useState<{ variantId: string; message: string } | null>(null);
  const uploading = useRef(false);
  const selected = variants.find(variant => variant.id === state.variantId);
  const background = easyBackgroundSettings(approvedEasyBackground(state.context));
  const showBackground = background.enabled && (background.custom || background.colors.length > 0);
  const activeBackground = Object.values(state.designData).find(view => typeof view.color === "string")?.color;
  if (!selected) return <p role="status">No specification is currently available.</p>;
  const localOptions = options.some(option => variants.some(variant => variant.optionValues?.[option.name])) || !modelVariants.length;
  const choices = localOptions ? variants.map(variant => ({ ...variant, optionValues: variant.optionValues ?? {} }))
    : modelVariants.map(variant => ({ id: variant.id, title: variant.name || Object.values(variant.optionValues).join(" / ") || variant.id, optionValues: variant.optionValues }));
  const selectedChoice = choices.find(variant => variant.id === (localOptions ? state.variantId : state.modelVariantId)) ?? choices[0];
  const choiceOptions = localOptions ? options : specifications.map(specification => ({ name: specification.name, values: specification.values.map(value => ({ value })) }));
  const fieldKey = (field: EasyDesignField) => `${field.placementId}:${field.id}`;
  const report = (cause: unknown) => setError({ variantId: state.variantId, message: cause instanceof Error ? cause.message : "Could not update this element." });
  function patch(field: EasyDesignField, changes: Record<string, unknown>) {
    setError(null);
    void state.patch(field, changes).catch(report);
  }
  async function upload(field: EasyDesignField, file: File | undefined) {
    if (!field.permissions.replace || !file || uploading.current) return;
    if (!file.size || file.size > MAX_CUSTOMIZATION_IMAGE_BYTES || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      report(new Error("Choose a JPEG, PNG, or WebP image, 10 MB or smaller.")); return;
    }
    uploading.current = true; setPendingId(fieldKey(field)); setError(null);
    try {
      const body = new FormData(); body.set("image", file);
      const response = await fetch("/api/store/customization-images", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || "Could not upload your photo.");
      const url = new URL(result.url, window.location.origin);
      if (url.origin !== window.location.origin || !/^\/api\/store\/customization-images\/[a-f0-9-]{36}$/.test(url.pathname)) throw new Error("The upload returned an invalid image URL.");
      await state.patch(field, { src: url.href, originSrc: url.href, fullSizeSrc: url.href });
    } catch (cause) { report(cause); }
    finally { uploading.current = false; setPendingId(""); }
  }
  return <section className="easy-custom-product" aria-label="Easy Customize" data-product-id={productId} data-variant-id={selected.id}
    data-work-id={workId} data-work-revision={workRevision} data-model-id={modelId} data-model-version={modelVersion}
    data-customization-mode="easy_customize" data-customization-available={contextAvailable === undefined ? undefined : String(contextAvailable)}
    data-customization-context-url={productId ? easyCustomizationContextUrl(productId, selected.id, state.modelVariantId) : undefined}>
    <fieldset className="easy-custom-product__controls" disabled={state.cartPending}>
    <p className="printine-store-detail__price">${(selected.priceCents / 100).toFixed(2)}</p>
    {selectedChoice ? <ProductSpecificationPicker options={choiceOptions} variants={choices} selected={selectedChoice}
      disabled={Boolean(pendingId) || state.pendingChanges > 0} onSelect={id => {
        if (localOptions) state.choose(id); else state.chooseModelVariant(id);
        setError(null);
      }} /> : null}
    {state.loading ? <div className="easy-custom-product__loading" role="status" aria-label="Loading personalization">
      <div className="skeleton skeleton--line skeleton--short" aria-hidden="true" />
      <div className="skeleton easy-custom-product__loading-field" aria-hidden="true" />
      <div className="skeleton easy-custom-product__loading-field" aria-hidden="true" />
    </div> : null}
    {state.context && !state.loading ? <>
    <header className="easy-custom-product__heading"><h2>Personalize this design</h2><span>Easy Customize</span></header>
    <div className="easy-custom-product__panel">
      <span className="easy-custom-product__free">Free Personalization</span>
      <>
        {showBackground ? <div className="easy-custom-product__field"><div className="easy-custom-product__label"><strong>Background color</strong></div>
          <div className="easy-custom-product__palette">
            <button type="button" className="easy-custom-product__unset" aria-label="Clear background color" aria-pressed={!activeBackground} onClick={() => state.setBackground("")} />
            {background.custom ? <EasyColorInput palette label="Custom background color" value={activeBackground} onChange={state.setBackground} /> : null}
            {background.colors.map(color => <button type="button" key={color} aria-label={`Use ${color}`} aria-pressed={Boolean(activeBackground) && easyPickerColor(activeBackground) === easyPickerColor(color)}
              style={{ backgroundColor: color }} onClick={() => state.setBackground(color)}>
              {Boolean(activeBackground) && easyPickerColor(activeBackground) === easyPickerColor(color) ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={easyPickerColor(color) === "#ffffff" ? "black" : "white"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg> : null}
            </button>)}
          </div>
        </div> : null}
        {easyFieldGroups(state.fields).map(group => <div className="easy-custom-product__place" key={group[0].placementId}>
          <h3 className="easy-custom-product__area">{group[0].areaName}</h3>
          <div className="easy-custom-product__field">
          {group.map(field => {
            const inputId = `${prefix}-${encodeURIComponent(fieldKey(field))}`;
            const options = easyFieldOptions(field), textOptions = easyTextOptions(field), fonts = easyFontChoices(field);
            const config = field.config, object = field.object;
            const color = typeof object.fill === "string" && /^#[a-f0-9]{6}$/i.test(object.fill) ? object.fill : "#000000";
            const currentFont = fonts.findIndex(font => Object.entries(font.patch).every(([key, value]) => String(object[key] ?? '') === String(value ?? '')));
            const enableColor = field.permissions.color === true;
            return <div className="easy-custom-product__configured-field" key={fieldKey(field)} role="group" aria-label={field.label}>
              <div className="easy-custom-product__label"><div className="easy-custom-product__field-title">
                <label htmlFor={field.permissions.edit || field.permissions.replace && !options.length ? inputId : undefined}>{field.label}</label>
                {config.description ? <EasyDescriptionPopover title={field.label} description={String(config.description)} /> : null}
              </div>
                {field.permissions.edit && config.maxCount ? <span>{[...String(object.text || "")].length}/{String(config.maxCount)}</span> : null}
                {config.moveable === true && (!field.permissions.replace || options.length > 0) ?
                  <button type="button" className="easy-custom-product__move" onClick={() => state.move(field)}>{field.permissions.move ? "Move" : "Adjust"}</button> : null}
              </div>
              {field.permissions.replace ? options.length ? <div className="easy-custom-product__image-options">
                {options.map((option, index) => <button type="button" key={`${String(option.value)}:${index}`} aria-label={String(option.label || option.name || `Option ${index + 1}`)}
                  aria-pressed={object.src === option.value} onClick={() => patch(field, { src: option.value, originSrc: option.value,
                    fullSizeSrc: option.fullSizeSrc || option.value, ...(option.thumbnailScale ? { thumbnailScale: option.thumbnailScale } : {}) })}>
                  <img src={String(option.thumbnailUrl || option.value)} alt="" width={72} height={72} loading="lazy" />
                </button>)}
              </div> : <div className="easy-custom-product__photo">
                {object.src ? <img src={String(object.src)} alt={field.label} width={56} height={56} /> : <span className="easy-custom-product__photo-placeholder">Photo</span>}
                <div className="easy-custom-product__photo-actions">
                {config.moveable === true ? <button type="button" className="easy-custom-product__move" onClick={() => state.move(field)}>{field.permissions.move ? "Move" : "Adjust"}</button> : null}
                <label className="easy-custom-product__replace" htmlFor={inputId}>{pendingId === fieldKey(field) ? "Uploading…" : "Replace"}
                  <input type="file" id={inputId} accept="image/jpeg,image/png,image/webp" disabled={Boolean(pendingId)} onChange={event => {
                    const file = event.target.files?.[0]; event.target.value = ""; void upload(field, file);
                  }} />
                </label>
                </div>
              </div> : field.permissions.edit ? textOptions.length ? <EasyOptionSelect id={inputId} label={field.label} value={String(object.text || "")}
                options={textOptions.map(text => ({ value: text, label: text }))}
                onChange={text => patch(field, { text })} /> : <EasyTextInput key={`${state.variantId}:${fieldKey(field)}`} id={inputId}
                value={String(object.text || "")} placeholder={String(config.hintText || "")} label={field.label}
                maxLength={Number(config.maxCount) || undefined} onCommit={text => state.patch(field, { text })} /> : null}
              {field.type === "text" && (fonts.length > 0 || enableColor) ? <div className="easy-custom-product__text-style">
                {fonts.length > 0 ? <EasyOptionSelect id={`${inputId}-font`} label={`${field.label}: font`}
                  value={currentFont < 0 ? "" : String(currentFont)} fallback={String(object.fontFamily || "Select font")} font={easyPreviewFont(object)}
                  options={fonts.map((font, index) => ({ value: String(index), label: font.label, font: easyPreviewFont(font.patch) }))}
                  onChange={value => { const font = fonts[Number(value)]; if (font) patch(field, font.patch); }} /> : null}
                {enableColor ? <EasyColorInput palette value={color} label={`${field.label}: color`} onChange={fill => patch(field, { fill })} /> : null}
              </div> : enableColor ? <div className="easy-custom-product__color">
                <span>Color</span><EasyColorInput value={color} label={`${field.label}: color`} onChange={fill => patch(field, { fill })} />
              </div> : null}
            </div>;
          })}
          </div>
        </div>)}
        {!state.fields.length && !showBackground ? <p role="status">No editable options are configured for this design.</p> : null}
      </>
    </div>
    </> : null}
    {state.error ? <p className="err" role="alert">{state.error}</p> : !state.loading && !state.context ? <p role="status">Personalization data is unavailable for this design.</p> : null}
    </fieldset>
    <EasyAddToCart state={state} disabled={Boolean(pendingId)} />
    {error?.variantId === state.variantId ? <p className="err" role="alert">{error.message}</p> : null}
  </section>;
}
