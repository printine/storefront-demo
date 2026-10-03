"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { DesignerOverlay } from "@/components/DesignerOverlay";
import { defaultsFromFields, EasyCustomizeForm } from "@/components/EasyCustomizeForm";
import { money, productBySlug } from "@/lib/catalog";
import { addToCart, newDesignSession } from "@/lib/store";
import type { PersonalizationMode } from "@/lib/types";

export default function ProductPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const product = productBySlug(slug);
  const [thumb, setThumb] = useState(0);
  const [qty, setQty] = useState(1);
  const [options, setOptions] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<PersonalizationMode | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [previewing, setPreviewing] = useState(false);
  const [designer, setDesigner] = useState(false);
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [error, setError] = useState("");

  const activeMode = mode ?? product?.defaultMode ?? "ready_to_buy";
  const fieldValues = useMemo(() => {
    if (!product?.template) return fields;
    return { ...defaultsFromFields(product.template.fields), ...fields };
  }, [product, fields]);

  if (!product) {
    return (
      <div className="w shophead">
        <h1 className="title">Product not found</h1>
        <Link href="/shop">Back to shop</Link>
      </div>
    );
  }

  const current = product;

  const selected = {
    ...Object.fromEntries(product.options.map((o) => [o.name, o.values[0].value])),
    ...options,
  };

  const variant =
    product.variants.find((v) => product.options.every((o) => v.optionValues[o.name] === selected[o.name])) ??
    product.variants[0];

  const supportsEasy = product.personalizationModes.includes("easy_customize");
  const supportsFull = product.personalizationModes.includes("full_custom");

  function updateField(key: string, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }));
  }

  function validateEasy() {
    if (!product?.template || activeMode !== "easy_customize") return true;
    const missing = product.template.fields.filter((f) => f.required && !(fieldValues[f.key] || "").trim());
    if (missing.length) {
      setError(`Complete required fields: ${missing.map((f) => f.label).join(", ")}`);
      return false;
    }
    setError("");
    return true;
  }

  function add() {
    if (activeMode === "easy_customize" && !validateEasy()) return;
    if (activeMode === "full_custom" && !fieldValues.fullText) {
      setDesigner(true);
      setError("Save a Full Custom design before adding to bag.");
      return;
    }
    addToCart({
      productId: current.id,
      variantId: variant.id,
      quantity: qty,
      designSessionId: activeMode === "ready_to_buy" ? undefined : newDesignSession(),
      designReference: activeMode === "ready_to_buy" ? undefined : `dref_${current.id}`,
      previewUrl: fieldValues.customText || fieldValues.name || fieldValues.fullText || current.title,
      personalizationMode: activeMode === "ready_to_buy" ? undefined : activeMode,
      snapshot: activeMode === "ready_to_buy" ? undefined : fieldValues,
    });
    router.push("/cart");
  }

  const previewText = fieldValues.customText || fieldValues.name || fieldValues.fullText || "YOUR IDEA";
  const bg = fieldValues.background || "#faf8f2";

  return (
    <section className="product-shell">
      <div className="w">
        <div className="breadcrumbs">
          Home / {product.collection} / {product.category}
        </div>
        <div className="product-layout">
          <div className="media-col">
            <div className="main-media" style={{ background: thumb === 1 ? "#e8e4dc" : "#f1f0ed" }}>
              <div className="media-actions">
                <button className="roundbtn" type="button" aria-label="Save">♡</button>
                <button
                  className="roundbtn"
                  type="button"
                  aria-label="Share"
                  onClick={() => navigator.clipboard.writeText(window.location.href)}
                >
                  ↗
                </button>
              </div>
              {product.cardKind === "phone" ? (
                <div className="phone" style={{ background: bg }}>
                  <div className="camera">
                    <i /><i /><i /><i />
                  </div>
                  <div className="phone-design">
                    <div className="photo-grid">
                      {["photo1", "photo2", "photo3", "photo4"].map((k) => (
                        <span key={k}>{fieldValues[k] || "PHOTO"}</span>
                      ))}
                    </div>
                    <b>{previewText}</b>
                    {fieldValues.initial ? <div className="muted">{fieldValues.initial}</div> : null}
                  </div>
                </div>
              ) : (
                <div className="shirt" style={{ zIndex: 1 }}>
                  <span>{previewText.replaceAll(" ", "\n")}</span>
                </div>
              )}
            </div>
            <div className="media-thumbs">
              {["Front preview", "Lifestyle", "Detail"].map((label, i) => (
                <button key={label} type="button" className={`media-thumb ${thumb === i ? "on" : ""}`} onClick={() => setThumb(i)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="product-info">
            <div className="ey">{product.subtitle}</div>
            <h1>{product.title}</h1>
            <div className="rating">
              ★★★★★ <b>{product.rating}</b> <span className="muted">· {product.reviews} reviews</span>
            </div>
            <div>
              <span className="product-price">{money(variant.price)}</span>
              {variant.compareAt ? <span className="oldprice">{money(variant.compareAt)}</span> : null}
            </div>
            <div className="delivery-banner">
              <b>New customer offer</b> · Personalized gifts from <b>$9.90</b>
            </div>
            {product.options.map((opt) => (
              <div className="selectrow" key={opt.name}>
                <span>{opt.name}</span>
                {opt.values.some((v) => v.colorHex) ? (
                  <div className="sizes">
                    {opt.values.map((v) => (
                      <button
                        key={v.value}
                        type="button"
                        className={selected[opt.name] === v.value ? "sel" : ""}
                        onClick={() => setOptions((o) => ({ ...o, [opt.name]: v.value }))}
                      >
                        {v.value}
                      </button>
                    ))}
                  </div>
                ) : (
                  <select
                    aria-label={opt.name}
                    value={selected[opt.name]}
                    onChange={(e) => setOptions((o) => ({ ...o, [opt.name]: e.target.value }))}
                  >
                    {opt.values.map((v) => (
                      <option key={v.value}>{v.value}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
            <div className="selectrow">
              <span>Quantity</span>
              <select aria-label="Quantity" value={qty} onChange={(e) => setQty(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </div>

            {supportsEasy || supportsFull ? (
              <div className="personalize-head">
                <div>
                  <div className="ey">Personalization</div>
                  <h3 style={{ margin: "5px 0" }}>Make this design yours</h3>
                </div>
                {supportsFull ? (
                  <button className="full-link" type="button" onClick={() => { setMode("full_custom"); setDesigner(true); }}>
                    Full Custom →
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="muted" style={{ marginTop: 18 }}>This product is ready to buy — no design step required.</p>
            )}

            {supportsEasy && activeMode === "easy_customize" && product.template ? (
              <EasyCustomizeForm fields={product.template.fields} values={fieldValues} onChange={updateField} />
            ) : null}

            {activeMode === "full_custom" ? (
              <div className="personalize-card">
                <span className="freepill">Full Custom</span>
                <p>Printine Designer session {fieldValues.fullText ? "saved" : "not started"}.</p>
                <button className="btn" type="button" onClick={() => setDesigner(true)}>
                  {fieldValues.fullText ? "Edit design" : "Design your own"}
                </button>
              </div>
            ) : null}

            {previewing ? <p className="muted">Preview updated from your current fields.</p> : null}
            {error ? <p className="err">{error}</p> : null}

            <div className="product-cta">
              <button className="btn" type="button" onClick={() => { validateEasy(); setPreviewing(true); }}>
                Preview
              </button>
              <button className="btn dark" type="button" onClick={add}>
                Add to bag · {money(variant.price * qty)}
              </button>
            </div>
            <div className="trust">
              <div>✓ Free personalization</div>
              <div>↻ Preview before ordering</div>
              <div>🚚 Printed & fulfilled by Printine</div>
            </div>
            {[
              ["details", "Product details", product.details],
              ["production", "Production & shipping", product.production],
              ["returns", "Returns & support", product.returns],
            ].map(([id, label, body]) => (
              <div key={id}>
                <button className="sectionline" type="button" onClick={() => setOpenSection(openSection === id ? null : id)}>
                  <span>{label}</span>
                  <b>{openSection === id ? "－" : "＋"}</b>
                </button>
                {openSection === id ? <p className="muted">{body}</p> : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      <DesignerOverlay
        open={designer}
        title={product.title}
        initialText={fieldValues.fullText || "MY SUMMER"}
        onClose={() => setDesigner(false)}
        onSave={(text) => {
          setFields((f) => ({ ...f, fullText: text }));
          setMode("full_custom");
          setDesigner(false);
          setError("");
        }}
      />
    </section>
  );
}
