"use client";

import { useState } from "react";
import type { ProductOption, StoreVariant } from "@/lib/server/products";

type PricedVariant = Pick<StoreVariant, "id" | "title" | "optionValues"> & { priceCents: number };

export function PrintineCustomizationPicker({ options, variants }: { options: ProductOption[]; variants: PricedVariant[] }) {
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "");
  const [notice, setNotice] = useState(false);
  const selected = variants.find((variant) => variant.id === variantId) ?? variants[0];

  if (!selected) return <p className="muted">This product is not available yet.</p>;

  function choose(name: string, value: string) {
    const matching = variants.find((variant) => variant.optionValues[name] === value && options.every((option) => option.name === name || variant.optionValues[option.name] === selected.optionValues[option.name]))
      ?? variants.find((variant) => variant.optionValues[name] === value);
    if (matching) { setVariantId(matching.id); setNotice(false); }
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
    <button className="printine-customize__button" type="button" onClick={() => setNotice(true)}>Customize <span aria-hidden="true">→</span></button>
    {notice ? <p className="printine-customize__notice" role="status">Selected: {options.length ? options.map((option) => selected.optionValues[option.name]).filter(Boolean).join(" / ") : selected.title}. Customization for this product is coming soon.</p> : null}
  </div>;
}
