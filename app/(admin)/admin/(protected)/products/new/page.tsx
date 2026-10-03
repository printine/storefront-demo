"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { StoreProduct } from "@/lib/server/products";

type SourceKind = "model" | "design_product" | "manual";

const sourceOptions: {
  kind: SourceKind;
  number: string;
  label: string;
  title: string;
  description: string;
  outcome: string;
}[] = [
  {
    kind: "model",
    number: "01",
    label: "PRINTINE MODEL",
    title: "Full Custom",
    description: "Start with a published model. Its options and SKUs come with it.",
    outcome: "From Model Catalog",
  },
  {
    kind: "design_product",
    number: "02",
    label: "DESIGN WORK",
    title: "Design work",
    description: "Start with a finished design. Printine sets its mode.",
    outcome: "Easy Customize / Ready to Buy",
  },
  {
    kind: "manual",
    number: "03",
    label: "REGULAR COMMERCE",
    title: "Manual product",
    description: "Create a standard listing with your own title, SKU and description.",
    outcome: "Created by you",
  },
];

export default function NewProductPage() {
  const router = useRouter();
  const [source, setSource] = useState<SourceKind>("model");
  const [title, setTitle] = useState("");
  const [sku, setSku] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function selectSource(next: SourceKind) {
    setSource(next);
    setError("");
  }

  async function createManual(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await adminRequest<{ product: StoreProduct }>("/products", {
        method: "POST",
        body: JSON.stringify({ sourceKind: "manual", title, sku, description }),
      });
      router.push(`/admin/products/${result.product.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create product.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="products-page product-source-page">
      <div className="head">
        <div>
          <div className="eyebrow">CATALOG <span>·</span> NEW PRODUCT</div>
          <h1>Create a product</h1>
          <p className="muted">Choose where it starts. You can finish the listing after creating a draft.</p>
        </div>
        <Link href="/admin/products" className="btn">← Products</Link>
      </div>

      <div className="product-source-section-head">
        <div>
          <span className="product-source-step">STEP 1 OF 2</span>
          <h2>Choose a source</h2>
        </div>
        <p>The source is fixed after creation.</p>
      </div>
      <div className="product-source-choices" role="group" aria-label="Product source">
        {sourceOptions.map((option) => (
          <button
            key={option.kind}
            type="button"
            className={`product-source-choice${source === option.kind ? " is-selected" : ""}`}
            aria-pressed={source === option.kind}
            aria-controls="product-source-next"
            disabled={busy}
            onClick={() => selectSource(option.kind)}
          >
            <span className="product-source-choice-top">
              <span className="product-source-number">{option.number}</span>
              <span className="product-source-selection" aria-hidden="true">{source === option.kind ? "✓" : ""}</span>
            </span>
            <span className="product-source-label">{option.label}</span>
            <span className="product-source-title">{option.title}</span>
            <span className="product-source-description">{option.description}</span>
            <span className="product-source-outcome">{option.outcome}</span>
          </button>
        ))}
      </div>

      <div className="product-source-next" id="product-source-next" role="region" aria-labelledby="product-source-next-title">
        <div className="product-source-next-header">
          <span className="product-source-step">STEP 2 OF 2</span>
          <h2 id="product-source-next-title">
            {source === "model" ? "Select a published model" : source === "design_product" ? "Select a design work" : "Add the essentials"}
          </h2>
          <p>
            {source === "model"
              ? "Choose a model to import its variants and SKUs. You can set store prices in the product editor."
              : source === "design_product"
                ? "Choose an approved design. You can adjust its title and store prices after import."
                : "Create a draft now, then add pricing, images and categories in the product editor."}
          </p>
        </div>

        {source === "manual" ? (
          <form className="product-source-form" onSubmit={createManual}>
            <div className="product-source-form-grid">
              <div className="field">
                <label htmlFor="new-title">Product title</label>
                <input id="new-title" className="input" required maxLength={200} placeholder="e.g. Everyday canvas tote" value={title} onChange={(event) => setTitle(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="new-sku">SKU</label>
                <input id="new-sku" className="input" required maxLength={64} placeholder="e.g. TOTE-001" value={sku} onChange={(event) => setSku(event.target.value)} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="new-description">Description <span className="product-source-optional">Optional</span></label>
              <textarea id="new-description" maxLength={2000} placeholder="A short description of the product" value={description} onChange={(event) => setDescription(event.target.value)} />
            </div>
            {error ? <p className="err" role="alert">{error}</p> : null}
            <div className="product-source-form-footer">
              <span>You can edit SKU and price later. Product source stays fixed.</span>
              <button className="btn primary" disabled={busy} type="submit">{busy ? "Creating…" : "Create draft →"}</button>
            </div>
          </form>
        ) : (
          <div className="product-source-next-action">
            <span>{source === "model" ? "Your model stays linked to Printine." : "The design mode stays linked to Printine."}</span>
            <Link className="btn primary" href={`/admin/products/import?kind=${source}`}>
              {source === "model" ? "Browse models" : "Browse designs"} <span aria-hidden="true">↗</span>
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
