"use client";

import Link from "next/link";
import { useState } from "react";
import { addToCart } from "@/lib/store";
import { useFullCustomProduct } from "./FullCustomProductState";

export function PrintineCustomizationPicker() {
  const { productId, options, variants, selected, saved, loadingPreview, preferredDraftId, choose } = useFullCustomProduct();
  const [addedVariantId, setAddedVariantId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const draftId = preferredDraftId || saved?.draftId;
  const designerParams = new URLSearchParams({ variant: selected.id });
  if (draftId) designerParams.set("draft", draftId);
  const designerHref = `/customize/${encodeURIComponent(productId)}?${designerParams}`;

  async function addSavedDesign() {
    if (!saved?.draftId || !saved.previewUrl || pending) return;
    setPending(true); setError("");
    try {
      await addToCart({ productId, variantId: selected.id, quantity: 1, personalizationMode: "full_custom",
        designSessionId: saved.draftId, designReference: String(saved.revision), previewUrl: saved.previewUrl }, true);
      setAddedVariantId(selected.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not add your design to your bag."); }
    finally { setPending(false); }
  }

  return <div className="printine-customize">
    <p className="printine-store-detail__price">${(selected.priceCents / 100).toFixed(2)}</p>
    {options.length ? options.map((option) => {
      const values = option.values.filter((entry) => variants.some((variant) => variant.optionValues[option.name] === entry.value));
      if (!values.length) return null;
      return <div className="printine-customize__option" role="group" aria-label={option.name} key={option.name}>
        <div className="printine-customize__label"><strong>{option.name}</strong><span>{selected.optionValues[option.name]}</span></div>
        <div className="printine-customize__values">{values.map((entry) => <button key={entry.value} type="button" className={selected.optionValues[option.name] === entry.value ? "is-selected" : ""} aria-pressed={selected.optionValues[option.name] === entry.value} onClick={() => choose(option.name, entry.value)}>{entry.colorHex ? <i aria-hidden="true" style={{ backgroundColor: entry.colorHex }} /> : null}{entry.value}</button>)}</div>
      </div>;
    }) : <div className="printine-customize__option"><div className="printine-customize__label"><strong>Specification</strong></div><div className="printine-customize__values"><span className="is-selected">{selected.title}</span></div></div>}
    {saved?.draftId && saved.previewUrl ? <p className="printine-customize__design-status">Your saved design is ready for this specification.</p> : null}
    <div className="printine-customize__actions">
      {saved?.draftId ? <button type="button" className="printine-customize__button" onClick={addSavedDesign} disabled={!saved.previewUrl || pending}>{pending ? "Adding…" : "Add to bag"}</button> : null}
      {loadingPreview
        ? <button type="button" className={saved?.draftId ? "printine-customize__edit" : "printine-customize__button"} disabled>Checking your design…</button>
        : <Link className={saved?.draftId ? "printine-customize__edit" : "printine-customize__button"} href={designerHref}>{saved?.draftId ? "Edit design" : "Customize →"}</Link>}
    </div>
    {saved?.draftId && !saved.previewUrl ? <p className="printine-customize__notice" role="status">Preparing your saved design preview before it can be added to your bag.</p> : null}
    {error ? <p className="err" role="alert">{error}</p> : null}
    {saved?.draftId && addedVariantId === selected.id ? <p className="printine-customize__added" role="status">Added to your bag.</p> : null}
  </div>;
}
