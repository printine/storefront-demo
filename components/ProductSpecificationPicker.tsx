"use client";

import { productOptionLabel } from "@/lib/product-option-label";

import type { ProductOption } from "@/lib/types";

export type SpecificationVariant = { id: string; title: string; optionValues: Record<string, string> };

/** Both customization modes select real variant combinations, not independent option flags. */
export function matchingSpecificationVariant(variants: SpecificationVariant[], options: ProductOption[], selected: SpecificationVariant, name: string, value: string) {
  return variants.find(variant => variant.optionValues[name] === value && options.every(option => option.name === name || variant.optionValues[option.name] === selected.optionValues[option.name]))
    ?? variants.find(variant => variant.optionValues[name] === value);
}

export function ProductSpecificationPicker({ options, variants, selected, onSelect, disabled = false }: {
  options: ProductOption[]; variants: SpecificationVariant[]; selected: SpecificationVariant;
  onSelect: (id: string) => void; disabled?: boolean;
}) {
  const groups = options.filter(option => option.values.some(entry => variants.some(variant => variant.optionValues[option.name] === entry.value)));
  return <>{groups.length ? groups.map(option => <div className="printine-customize__option" role="group" aria-label={productOptionLabel(option.name)} key={option.name}>
    <div className="printine-customize__label"><strong>{productOptionLabel(option.name)}</strong><span>{selected.optionValues[option.name]}</span></div>
    <div className="printine-customize__values">{option.values.filter(entry => variants.some(variant => variant.optionValues[option.name] === entry.value)).map(entry =>
      <button key={entry.value} type="button" disabled={disabled} className={selected.optionValues[option.name] === entry.value ? "is-selected" : ""}
        aria-pressed={selected.optionValues[option.name] === entry.value} onClick={() => {
          const next = matchingSpecificationVariant(variants, groups, selected, option.name, entry.value);
          if (next) onSelect(next.id);
        }}>{entry.colorHex ? <i aria-hidden="true" style={{ backgroundColor: entry.colorHex }} /> : null}{entry.value}</button>)}
    </div>
  </div>) : <div className="printine-customize__option" role="group" aria-label="Specification">
    <div className="printine-customize__label"><strong>Specification</strong></div>
    <div className="printine-customize__values">{variants.map(variant => <button key={variant.id} type="button" disabled={disabled}
      className={selected.id === variant.id ? "is-selected" : ""} aria-pressed={selected.id === variant.id} onClick={() => onSelect(variant.id)}>{variant.title}</button>)}</div>
  </div>}</>;
}
