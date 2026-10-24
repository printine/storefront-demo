"use client";

import { productOptionLabel } from "@/lib/product-option-label";

import type { ModelDetails, ModelPackaging } from "@/lib/server/model-details";

export const printineCost = (amount: number | null, currency: string) => amount === null ? "Not supplied" :
  currency === "CNY" ? `¥${amount.toFixed(2)}` : `${currency} ${amount.toFixed(2)}`;
const measure = (value: number | null | undefined, unit: string) => value === null || value === undefined ? "—" : `${value.toLocaleString()} ${unit}`;

export function DesignModelReference({ details, error, busy, onCopyPackaging }: {
  details: ModelDetails | null;
  error: string;
  busy: boolean;
  onCopyPackaging: (packaging: ModelPackaging, name: string) => void;
}) {
  return <section className="box design-model-reference" aria-labelledby="design-model-reference-heading">
    <div className="design-model-reference__head"><h4 id="design-model-reference-heading">Model specifications &amp; cost</h4><span>Reference</span></div>
    {!details ? <p className="muted" role={error ? "alert" : "status"}>{error || "Loading the associated Printine model…"}</p> : <>
      <p className="design-model-reference__name">{details.modelName} <span>· current v{details.publishedVersion}</span></p>
      <p className="muted">Current model prices and package measurements. The approved design has no confirmed sellable specifications yet. Copy measurements only after checking this work.</p>
      {details.specs.length ? <dl className="design-model-reference__specs">{details.specs.map((spec, index) => <div key={`${spec.name}:${index}`}><dt>{productOptionLabel(spec.name)}</dt><dd>{spec.values.join(" / ") || "Not supplied"}</dd></div>)}</dl> : null}
      {details.variants.length ? <div className="design-model-reference__variants">{details.variants.map(variant => <article key={variant.id}>
        <header><strong>{Object.values(variant.optionValues).join(" / ") || variant.name}</strong><div><span>Model supply price</span><strong>{printineCost(variant.salePrice, variant.saleCurrency)}</strong></div></header>
        <dl className="design-model-reference__metrics">
          <div><dt>Package · L × W × H</dt><dd>{variant.packaging ? `${measure(variant.packaging.lengthCm, "").trim()} × ${measure(variant.packaging.widthCm, "").trim()} × ${measure(variant.packaging.heightCm, "").trim()} cm` : "Not supplied"}</dd></div>
          <div><dt>Weight</dt><dd>{measure(variant.packaging?.weightGrams, "g")}</dd></div><div><dt>Volume</dt><dd>{measure(variant.packaging?.volumeCm3, "cm³")}</dd></div>
        </dl>
        {variant.packaging && Object.values(variant.packaging).some(value => value !== null) ? <button className="btn" type="button" disabled={busy} aria-label={`Use package measurements from ${variant.name}`} onClick={() => onCopyPackaging(variant.packaging!, variant.name)}>Use measurements</button> : null}
      </article>)}</div> : <p className="muted">Printine has not supplied variants, source prices or package measurements for this model.</p>}
      <p className="muted design-model-reference__footnote">Model supply prices are read-only and shown only in admin. The final design work cost has not been supplied. Store selling prices are set in USD above.</p>
      <p className="muted design-model-reference__footnote">Read {new Date(details.fetchedAt).toLocaleString()} · Refresh source to update the reference.</p>
    </>}
  </section>;
}
