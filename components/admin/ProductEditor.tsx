"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ChangeModelModal,
  CreateProductModal,
  ModelCatalogModal,
  ModelDetailModal,
} from "@/components/admin/PrintineModals";
import { Tag } from "@/components/admin/ui";
import { MODELS } from "@/lib/admin/mock-data";
import type { PrintineModel, Product } from "@/lib/admin/types";

export function ProductEditor({
  initial,
  isNew,
}: {
  initial: Product;
  isNew: boolean;
}) {
  const router = useRouter();
  const [product, setProduct] = useState(initial);
  const [saved, setSaved] = useState(false);
  const [createOpen, setCreateOpen] = useState(isNew && !initial.printineModelId);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [detail, setDetail] = useState<PrintineModel | null>(null);
  const [pendingModel, setPendingModel] = useState<PrintineModel | null>(null);
  const [tagInput, setTagInput] = useState("");
  const [optionDraft, setOptionDraft] = useState("");

  const model = MODELS.find((m) => m.id === product.printineModelId);

  function applyModel(next: PrintineModel, replace: boolean) {
    if (replace) {
      const colorHexOnColor = next.colorNames.map((value, i) => ({
        value,
        colorHex: ["#111111", "#FFFFFF", "#1E3A8A", "#6B7280", "#C81E1E", "#166534"][i] ?? "#888888",
      }));
      setProduct({
        ...product,
        title: next.name,
        description: next.description,
        slug: next.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        isPod: true,
        printineModelId: next.id,
        options: [
          { name: "Color", values: colorHexOnColor },
          { name: "Size", values: next.sizeNames.map((value) => ({ value })) },
        ],
        variants: colorHexOnColor.slice(0, 2).flatMap((color) =>
          next.sizeNames.slice(0, 2).map((size) => ({
            title: `${color.value} / ${size}`,
            sku: `${next.id}-${color.value.slice(0, 3).toUpperCase()}-${size}`,
            price: Math.round(next.fromPrice * 2.8 * 100) / 100,
            compareAt: Math.round(next.fromPrice * 3.5 * 100) / 100,
            status: "active",
            printineVariantId: `${next.id}-${color.value}-${size}`,
          })),
        ),
        seoTitle: next.name,
        seoDescription: next.description,
      });
    } else {
      setProduct({ ...product, isPod: true, printineModelId: next.id });
    }
    setPendingModel(null);
    setCatalogOpen(false);
    setDetail(null);
    setCreateOpen(false);
  }

  function chooseModel(next: PrintineModel) {
    if (product.printineModelId && product.printineModelId !== next.id && !isNew) {
      setPendingModel(next);
      return;
    }
    applyModel(next, true);
  }

  function addTag() {
    const value = tagInput.trim();
    if (!value || product.tags.includes(value)) return;
    setProduct({ ...product, tags: [...product.tags, value] });
    setTagInput("");
  }

  function addOptionValue(optionIndex: number) {
    const value = optionDraft.trim();
    if (!value) return;
    const options = product.options.map((opt, i) =>
      i === optionIndex
        ? {
            ...opt,
            values: [
              ...opt.values,
              opt.name.toLowerCase() === "color" ? { value, colorHex: "#888888" } : { value },
            ],
          }
        : opt,
    );
    setProduct({ ...product, options });
    setOptionDraft("");
  }

  return (
    <>
      <div className="head">
        <div>
          <button className="btn" onClick={() => router.push("/admin/products")}>
            ← Products
          </button>
          <h1 style={{ marginTop: 12 }}>{product.title || "New product"}</h1>
          <div className="muted">Product + POD configuration</div>
        </div>
        <button
          className="btn primary"
          onClick={() => {
            setSaved(true);
            window.setTimeout(() => setSaved(false), 1600);
          }}
        >
          {saved ? "Preview saved" : "Save preview"}
        </button>
      </div>
      <div className="editor">
        <div className="stack">
          <div className="box">
            <h3>Basic information</h3>
            <div className="field">
              <label>Title</label>
              <input className="input" value={product.title} onChange={(e) => setProduct({ ...product, title: e.target.value })} />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea value={product.description} onChange={(e) => setProduct({ ...product, description: e.target.value })} />
            </div>
          </div>
          <div className="box">
            <h3>Media</h3>
            <div className="media">Drop product images here or browse files</div>
          </div>
          <div className="box">
            <h3>Variants</h3>
            {product.options.map((option, optionIndex) => (
              <div className="option-card" key={option.name}>
                <div className="field">
                  <label>Option name</label>
                  <input
                    className="input"
                    value={option.name}
                    onChange={(e) => {
                      const options = product.options.map((o, i) => (i === optionIndex ? { ...o, name: e.target.value } : o));
                      setProduct({ ...product, options });
                    }}
                  />
                </div>
                <div className="field">
                  <label>Option values{option.name.toLowerCase() === "color" ? " · Color Hex on Color values" : ""}</label>
                  <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
                    {option.values.map((v) => (
                      <span className="tag" key={v.value} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {v.colorHex ? (
                          <span style={{ width: 10, height: 10, borderRadius: "50%", background: v.colorHex, border: "1px solid #ddd" }} />
                        ) : null}
                        {v.value}
                        {v.colorHex ? ` ${v.colorHex}` : ""}
                      </span>
                    ))}
                    <input
                      className="input"
                      style={{ maxWidth: 140 }}
                      placeholder="+ Add value"
                      value={optionDraft}
                      onChange={(e) => setOptionDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addOptionValue(optionIndex);
                        }
                      }}
                    />
                    <button className="btn" onClick={() => addOptionValue(optionIndex)}>
                      + Add value
                    </button>
                  </div>
                </div>
              </div>
            ))}
            <button
              className="btn"
              style={{ marginBottom: 16 }}
              onClick={() =>
                setProduct({
                  ...product,
                  options: [...product.options, { name: "Option", values: [] }],
                })
              }
            >
              + Add another option
            </button>
            <div className="muted" style={{ marginBottom: 8 }}>
              Variants are generated automatically from option combinations. No inventory fields.
            </div>
            <div className="variants">
              <b>Variant</b>
              <b>SKU</b>
              <b>Price</b>
              <b>Compare</b>
              <b>Status</b>
            </div>
            {product.variants.map((variant, i) => (
              <div className="variants" key={variant.sku}>
                <span>{variant.title}</span>
                <input
                  className="input"
                  value={variant.sku}
                  onChange={(e) => {
                    const variants = product.variants.map((v, idx) => (idx === i ? { ...v, sku: e.target.value } : v));
                    setProduct({ ...product, variants });
                  }}
                />
                <input
                  className="input"
                  value={variant.price}
                  onChange={(e) => {
                    const variants = product.variants.map((v, idx) => (idx === i ? { ...v, price: Number(e.target.value) } : v));
                    setProduct({ ...product, variants });
                  }}
                />
                <input
                  className="input"
                  value={variant.compareAt ?? ""}
                  onChange={(e) => {
                    const variants = product.variants.map((v, idx) =>
                      idx === i ? { ...v, compareAt: e.target.value ? Number(e.target.value) : undefined } : v,
                    );
                    setProduct({ ...product, variants });
                  }}
                />
                <select
                  value={variant.status}
                  onChange={(e) => {
                    const variants = product.variants.map((v, idx) =>
                      idx === i ? { ...v, status: e.target.value as "draft" | "active" } : v,
                    );
                    setProduct({ ...product, variants });
                  }}
                >
                  <option value="active">Active</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            ))}
          </div>
          <div className="box">
            <h3>
              Print-on-Demand {product.isPod ? <Tag tone="green">Enabled</Tag> : <Tag>Off</Tag>}
            </h3>
            {model ? (
              <>
                <p className="muted">One Printine model is connected to this demo product.</p>
                <div className="selected-model">
                  <div className="modelimg">{model.imageLabel}</div>
                  <div>
                    <b>{model.name}</b>
                    <div className="muted">
                      {model.id} · {model.category} · {model.method}
                    </div>
                    <div style={{ marginTop: 6 }}>
                      <span className="cost">From ${model.fromPrice.toFixed(2)}</span>{" "}
                      <span className="muted">
                        · {model.colors} colors · {model.sizes} sizes
                      </span>
                    </div>
                  </div>
                  <button className="btn" onClick={() => setCatalogOpen(true)}>
                    Change model
                  </button>
                </div>
              </>
            ) : (
              <button className="btn primary" onClick={() => setCatalogOpen(true)}>
                Connect Printine model
              </button>
            )}
          </div>
        </div>
        <aside className="stack">
          <div className="box">
            <h3>Status</h3>
            <select value={product.status} onChange={(e) => setProduct({ ...product, status: e.target.value as "draft" | "active" })}>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
            </select>
          </div>
          <div className="box">
            <h3>Organization</h3>
            <div className="field">
              <label>Categories</label>
              <div className="chips">
                {product.categories.map((c) => (
                  <span className="chip" key={c}>
                    {c}{" "}
                    <button onClick={() => setProduct({ ...product, categories: product.categories.filter((x) => x !== c) })}>×</button>
                  </span>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Collections</label>
              <div className="chips">
                {product.collections.map((c) => (
                  <span className="chip" key={c}>
                    {c}{" "}
                    <button onClick={() => setProduct({ ...product, collections: product.collections.filter((x) => x !== c) })}>×</button>
                  </span>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Tags</label>
              <div className="chips">
                {product.tags.map((t) => (
                  <span className="chip" key={t}>
                    {t} ×
                  </span>
                ))}
              </div>
              <input
                className="input"
                style={{ marginTop: 8 }}
                placeholder="Add tag"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addTag();
                  }
                }}
              />
            </div>
            <div className="field">
              <label>Attributes</label>
              <input className="input" value={product.attributes} onChange={(e) => setProduct({ ...product, attributes: e.target.value })} />
            </div>
            <div className="field">
              <label>Non-selling attributes</label>
              <input
                className="input"
                value={product.nonSellingAttributes}
                onChange={(e) => setProduct({ ...product, nonSellingAttributes: e.target.value })}
              />
            </div>
          </div>
          <div className="box">
            <h3>SEO</h3>
            <div className="field">
              <label>Title</label>
              <input className="input" value={product.seoTitle} onChange={(e) => setProduct({ ...product, seoTitle: e.target.value })} />
            </div>
            <div className="field">
              <label>Description</label>
              <textarea value={product.seoDescription} onChange={(e) => setProduct({ ...product, seoDescription: e.target.value })} />
            </div>
            <div className="field">
              <label>Slug</label>
              <input className="input" value={product.slug} onChange={(e) => setProduct({ ...product, slug: e.target.value })} />
            </div>
          </div>
        </aside>
      </div>

      <CreateProductModal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          router.push("/admin/products");
        }}
        onManual={() => setCreateOpen(false)}
        onBrowse={() => {
          setCreateOpen(false);
          setCatalogOpen(true);
        }}
      />
      <ModelCatalogModal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        onDetails={(m) => {
          setCatalogOpen(false);
          setDetail(m);
        }}
        onSelect={chooseModel}
      />
      <ModelDetailModal
        model={detail}
        onBack={() => {
          setDetail(null);
          setCatalogOpen(true);
        }}
        onSelect={chooseModel}
      />
      <ChangeModelModal
        open={Boolean(pendingModel)}
        modelName={pendingModel?.name ?? ""}
        onCancel={() => setPendingModel(null)}
        onReferenceOnly={() => pendingModel && applyModel(pendingModel, false)}
        onReimport={() => pendingModel && applyModel(pendingModel, true)}
      />
    </>
  );
}
