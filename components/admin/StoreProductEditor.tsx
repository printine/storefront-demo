"use client";

import { useAdminReadOnly } from "./AdminAccess";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, CircleAlert, CircleCheck, X } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import type { ProductOption, StoreProduct, StoreVariant } from "@/lib/server/products";
import type { ModelDisplayAttribute, ModelPresentation } from "@/lib/model-presentation";
import { modelAttributePresets } from "@/lib/model-attributes";
import type { ModelDetails, ModelPackaging } from "@/lib/server/model-details";
import { ProductModelPicker } from "./ProductModelPicker";
import { ProductModelVersion } from "./ProductModelVersion";
import { ProductAttributesEditor, ProductModelDetails, presetFromPrintine } from "./ProductModelDetails";
import { ProductCategory, ProductOrganization } from "./ProductOrganization";
import { ProductMediaEditor } from "./ProductMediaEditor";
import type { MediaPreferences, ProductMediaItem } from "@/lib/product-media";
import { ProductDescriptionEditor, plainDescriptionHtml } from "./ProductDescriptionEditor";
import { ProductSearchListing } from "./ProductSearchListing";
import { Tag } from "./ui";
import { ProductVariantBulkEditor } from "./ProductVariantBulkEditor";
import { DesignModelReference, printineCost as sourceCost } from "./DesignModelReference";
import { applyVariantBulkEdit, variantMeasurementFields as measurementFields, variantPriceCents as centsFromText, type VariantBulkEdit, type VariantMeasurementKey as MeasurementKey } from "@/lib/variant-bulk";

type Taxonomy = { id: string; name: string };
const modeLabel = { full_custom: "Full Custom", easy_customize: "Easy Customize", ready_to_buy: "Ready to buy", standard: "Standard" };
const moneyText = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);
function newVariant(title: string, sku: string, index: number): StoreVariant {
  return { id: `new_${crypto.randomUUID()}`, sourceVariantId: null, title, optionValues: {}, sku, priceCents: null, compareAtCents: null, status: "active", sortOrder: index };
}

export function StoreProductEditor({ id }: { id: string }) {
  const readOnly = useAdminReadOnly();
  const router = useRouter();
  const [product, setProduct] = useState<StoreProduct | null>(null);
  const [categories, setCategories] = useState<Taxonomy[]>([]);
  const [collections, setCollections] = useState<Taxonomy[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionHtml, setDescriptionHtml] = useState<string | null>(null);
  const [descriptionEditorVersion, setDescriptionEditorVersion] = useState(0);
  const [slug, setSlug] = useState("");
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [productAttributes, setProductAttributes] = useState<ModelDisplayAttribute[] | null>(null);
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [sourceImageHidden, setSourceImageHidden] = useState(false);
  const [sourceMedia, setSourceMedia] = useState<ProductMediaItem[]>([]);
  const [mediaError, setMediaError] = useState("");
  const [mediaRetry, setMediaRetry] = useState(0);
  const [mediaLoadedKey, setMediaLoadedKey] = useState("");
  const [mediaPreferences, setMediaPreferences] = useState<MediaPreferences>({ order: [], hidden: [] });
  const [options, setOptions] = useState<ProductOption[]>([]);
  const [optionDrafts, setOptionDrafts] = useState<Record<number, string>>({});
  const [variants, setVariants] = useState<StoreVariant[]>([]);
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [variantBulkNotice, setVariantBulkNotice] = useState("");
  const selectAllVariants = useRef<HTMLInputElement>(null);
  const [modelPresentation, setModelPresentation] = useState<ModelPresentation<number | string | null> | null>(null);
  const [modelDetails, setModelDetails] = useState<ModelDetails | null>(null);
  const [modelDetailsError, setModelDetailsError] = useState("");
  const [expandedVariantIds, setExpandedVariantIds] = useState<string[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [comparePrices, setComparePrices] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"draft" | "published">("draft");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [collectionIds, setCollectionIds] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [deleteName, setDeleteName] = useState("");
  const [showDelete, setShowDelete] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  function load(value: StoreProduct) {
    setProduct(value); setTitle(value.title); setDescription(value.description); setDescriptionHtml(value.descriptionHtml); setDescriptionEditorVersion((version) => version + 1); setSlug(value.slug); setSeoTitle(value.seoTitle); setSeoDescription(value.seoDescription);
    setProductAttributes(value.productAttributes); setImageIds(value.imageIds); setSourceImageHidden(value.sourceImageHidden); setOptions(value.options);
    setMediaPreferences(value.mediaPreferences ?? { order: [], hidden: [] });
    setVariants(value.variants); setSelectedVariantIds([]); setVariantBulkNotice(""); setModelPresentation(value.modelPresentation); setModelDetails(null); setModelDetailsError("");
    setExpandedVariantIds((current) => {
      const existing = current.filter((variantId) => value.variants.some((variant) => variant.id === variantId));
      return value.sourceKind === "design_product" ? value.variants.map(variant => variant.id) : existing;
    });
    setPrices(Object.fromEntries(value.variants.map((item) => [item.id, moneyText(item.priceCents)])));
    setComparePrices(Object.fromEntries(value.variants.map((item) => [item.id, moneyText(item.compareAtCents)])));
    setStatus(value.status); setCategoryIds(value.categoryIds); setCollectionIds(value.collectionIds); setTags(value.tags);
  }
  useEffect(() => {
    Promise.all([adminRequest<{ product: StoreProduct }>(`/products/${id}`), adminRequest<{ categories: Taxonomy[] }>("/categories"), adminRequest<{ collections: Taxonomy[] }>("/collections")])
      .then(([a, b, c]) => { load(a.product); setCategories(b.categories); setCollections(c.collections); })
      .catch((cause) => setError(cause.message));
  }, [id]);
  useEffect(() => {
    if (!product || product.sourceKind === "manual") return;
    let active = true;
    const key = `${id}:${product.sourceId}:${product.sourceVersion}:${product.sourceAppId}:${product.sourceEnvironment}:${mediaRetry}`;
    void adminRequest<{ media: ProductMediaItem[] }>(`/products/${id}/media`).then((data) => { if (active) { setSourceMedia(data.media); setMediaError(""); } })
      .catch((cause) => { if (active) { setSourceMedia([]); setMediaError(`${cause instanceof Error ? cause.message : "Printine gallery could not be loaded."} Your saved media preferences are unchanged.`); } })
      .finally(() => { if (active) setMediaLoadedKey(key); });
    return () => { active = false; };
  }, [id, product, mediaRetry]);
  useEffect(() => {
    const count = variants.filter(v => selectedVariantIds.includes(v.id)).length;
    if (selectAllVariants.current) selectAllVariants.current.indeterminate = count > 0 && count < variants.length;
  }, [selectedVariantIds, variants]);
  function setVariant(index: number, patch: Partial<StoreVariant>) { setVariants((items) => items.map((item, position) => position === index ? { ...item, ...patch } : item)); }
  function applyVariantEdit(ids: string[], edit: VariantBulkEdit) {
    const next = applyVariantBulkEdit({ variants, prices, comparePrices, modelPresentation }, ids, edit);
    setVariants(next.variants); setPrices(next.prices); setComparePrices(next.comparePrices); setModelPresentation(next.modelPresentation);
    setMessage(""); setError(""); setVariantBulkNotice(`Updated ${ids.length} variant${ids.length === 1 ? "" : "s"}. Review the values, then Save to keep these changes.`);
  }
  function setMeasurement(variantId: string, key: MeasurementKey, text: string) {
    setModelPresentation((current) => {
      const base = current ?? {
        sizeChart: variants.map((variant) => ({ variantId: variant.id, lengthCm: null, widthCm: null, heightCm: null, weightGrams: null, volumeCm3: null })),
      };
      return { ...base, sizeChart: base.sizeChart.map((row) => row.variantId === variantId ? { ...row, [key]: text } : row) };
    });
  }
  function resetMeasurements() {
    if (!modelDetails) return;
    const sourceVariants = new Map(modelDetails.variants.map((variant) => [variant.id, variant]));
    setModelPresentation((current) => ({
      productionDaysMin: current?.productionDaysMin === undefined ? modelDetails.productionDaysMin : current.productionDaysMin,
      productionDaysMax: current?.productionDaysMax === undefined ? modelDetails.productionDaysMax : current.productionDaysMax,
      sizeChart: variants.map((variant) => {
        const packaging = variant.sourceVariantId ? sourceVariants.get(variant.sourceVariantId)?.packaging : null;
        return { variantId: variant.id, lengthCm: packaging?.lengthCm ?? null, widthCm: packaging?.widthCm ?? null, heightCm: packaging?.heightCm ?? null, weightGrams: packaging?.weightGrams ?? null, volumeCm3: packaging?.volumeCm3 ?? null };
      }),
    }));
  }
  function toggleVariantDetails(variantId: string) {
    setExpandedVariantIds((current) => current.includes(variantId) ? current.filter((item) => item !== variantId) : [...current, variantId]);
  }
  function copyDesignPackaging(packaging: ModelPackaging, name: string) {
    if (!modelDetails || product?.sourceKind !== "design_product" || variants.length !== 1) return;
    setModelPresentation(current => ({
      ...current,
      sourceReference: { kind: "design_model_reference", modelId: modelDetails.modelId, publishedVersion: modelDetails.publishedVersion, fetchedAt: modelDetails.fetchedAt },
      sizeChart: [{ variantId: variants[0].id, ...packaging }],
    }));
    setExpandedVariantIds([variants[0].id]);
    setVariantBulkNotice(`Copied package measurements from ${name}. Review them, then Save to keep these changes.`);
  }
  function applyManualOptions(next: ProductOption[]) {
    setOptions(next); setError("");
    if (next.some((option) => !option.values.length)) return;
    const combinations = next.length ? next.reduce<string[]>((list, option) => list.flatMap((prefix) => option.values.map((value) => prefix ? `${prefix} / ${value.value}` : value.value)), [""]) : ["Default"];
    if (combinations.length > 100) { setError("Limit manual products to 100 option combinations."); return; }
    const previous = new Map(variants.map((variant) => [variant.title, variant]));
    const base = variants[0]?.sku.replace(/-[0-9]+$/, "") || "SKU";
    const nextVariants = combinations.map((name, index) => previous.get(name) ?? newVariant(name, `${base}-${index + 1}`, index));
    setVariants(nextVariants);
    setSelectedVariantIds(current => current.filter(variantId => nextVariants.some(variant => variant.id === variantId)));
  }
  function addOptionValue(index: number) {
    const value = (optionDrafts[index] || "").trim();
    if (!value || options[index].values.some((item) => item.value.toLowerCase() === value.toLowerCase())) return;
    applyManualOptions(options.map((option, position) => position === index ? { ...option, values: [...option.values, option.name.toLowerCase() === "color" ? { value, colorHex: "#888888" } : { value }] } : option));
    setOptionDrafts((current) => ({ ...current, [index]: "" }));
  }
  async function createCollection(name: string): Promise<Taxonomy> {
    const result = await adminRequest<{ collection: Taxonomy }>("/collections", { method: "POST", body: JSON.stringify({ name }) });
    setCollections((current) => [...current, result.collection]);
    return result.collection;
  }
  async function uploadImages(files: File[]) {
    if (!files.length) return;
    if (imageIds.length + files.length > 12) { setError("A product can have up to 12 images."); return; }
    setBusy(true); setError(""); setMessage("");
    const next = [...imageIds];
    try {
      for (const file of files) {
        const form = new FormData(); form.append("image", file);
        const response = await fetch("/api/admin/catalog-images", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body: form });
        const result = await response.json() as { imageId?: string; error?: string };
        if (!response.ok || !result.imageId) throw new Error(result.error || "Image upload failed.");
        next.push(result.imageId);
        setImageIds([...next]);
      }
      setMessage(`${files.length} image${files.length === 1 ? "" : "s"} uploaded. Save the product to keep ${files.length === 1 ? "it" : "them"}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Image upload failed."); }
    finally { setBusy(false); }
  }
  async function save(): Promise<boolean> {
    setBusy(true); setError(""); setMessage("");
    try {
      const variantPayload = variants.map((item) => ({ id: item.id, title: item.title, sku: item.sku, status: item.status, priceCents: centsFromText(prices[item.id] ?? ""), compareAtCents: centsFromText(comparePrices[item.id] ?? "") }));
      const result = await adminRequest<{ product: StoreProduct }>(`/products/${id}`, { method: "PATCH", body: JSON.stringify({ title, description, descriptionHtml, slug, seoTitle, seoDescription, ...(productAttributes !== null ? { productAttributes } : {}), tags, imageIds, sourceImageHidden, mediaPreferences, options, status, categoryIds, collectionIds, variants: variantPayload, ...(product?.sourceKind !== "manual" && modelPresentation ? { modelPresentation } : {}) }) });
      const reconnected = product?.sourceKind === "model" && product.sourceAppId !== result.product.sourceAppId;
      load(result.product); setMessage(status === "published" ? reconnected ? "Product published and connected to the current Printine App." : "Product published." : "Draft saved."); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save product."); return false; }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true); setError("");
    try { await adminRequest(`/products/${id}`, { method: "DELETE", body: JSON.stringify({ confirmName: deleteName }) }); router.push("/admin/products"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not delete product."); setBusy(false); }
  }
  async function refreshDesignSource() {
    if (!window.confirm("Refreshing this design resets its SKU price, packaging and production estimate, and returns the product to draft. Continue?")) return;
    setBusy(true); setError("");
    try { const result = await adminRequest<{ product: StoreProduct }>(`/products/${id}/refresh-design`, { method: "POST" }); load(result.product); setMessage("Design work refreshed. Review the price before publishing."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not refresh design work."); }
    finally { setBusy(false); }
  }
  if (!product) return <section className="products-page">{error ? <p className="err" role="alert">{error}</p> : <p className="muted">Loading product…</p>}</section>;
  const sourceImage = product.sourceKind === "model" ? `/api/admin/printine/images/model/${encodeURIComponent(product.sourceId!)}` : product.sourceKind === "design_product" ? `/api/admin/printine/images/design_product/${encodeURIComponent(product.sourceId!)}` : null;
  const sourceHasVariants = product.sourceKind === "model" && variants.some((item) => item.sourceVariantId !== null);
  const hasPrintineDetails = product.sourceKind !== "manual";
  const modelSourceVariants = new Map(modelDetails?.variants.map((variant) => [variant.id, variant]) ?? []);
  const selectedIds = variants.filter(variant => selectedVariantIds.includes(variant.id)).map(variant => variant.id);
  const mediaLoading = product.sourceKind !== "manual" && mediaLoadedKey !== `${id}:${product.sourceId}:${product.sourceVersion}:${product.sourceAppId}:${product.sourceEnvironment}:${mediaRetry}`;
  const initialAttributes = product.productAttributes ?? (modelDetails ? modelAttributePresets(modelDetails) : modelDetailsError ? [] : null);
  const initialPresentation = product.modelPresentation ? { ...product.modelPresentation,
    ...(product.modelPresentation.productionDaysMin === undefined && modelDetails ? { productionDaysMin: modelDetails.productionDaysMin } : {}),
    ...(product.modelPresentation.productionDaysMax === undefined && modelDetails ? { productionDaysMax: modelDetails.productionDaysMax } : {}),
  } : modelDetails || modelDetailsError ? presetFromPrintine(modelDetails, product.variants) : null;
  const dirty = title !== product.title || description !== product.description || descriptionHtml !== product.descriptionHtml || slug !== product.slug ||
    seoTitle !== product.seoTitle || seoDescription !== product.seoDescription || status !== product.status ||
    JSON.stringify([productAttributes, imageIds, sourceImageHidden, mediaPreferences, options, variants, modelPresentation, categoryIds, collectionIds, tags]) !==
    JSON.stringify([initialAttributes, product.imageIds, product.sourceImageHidden, product.mediaPreferences ?? { order: [], hidden: [] }, product.options, product.variants, initialPresentation, product.categoryIds, product.collectionIds, product.tags]) ||
    variants.some(item => prices[item.id] !== moneyText(item.priceCents) || comparePrices[item.id] !== moneyText(item.compareAtCents));
  return <section className="products-page product-edit-page">
    <div className="head product-editor-head"><div><Link className="btn" href="/admin/products">← Products</Link><h1>{title || "New product"}</h1><p className="muted">Product + {product.sourceKind === "manual" ? "store" : "POD"} configuration</p></div><div className="product-editor-actions"><a className="btn" href={`/products/printine/${encodeURIComponent(product.id)}?preview=1`} target="_blank" rel="noopener noreferrer" title="Preview the last saved version in the storefront">Preview ↗</a><details className="product-editor-more"><summary className="btn">More actions ▾</summary><div className="product-editor-more__menu"><button type="button" aria-label="Delete product" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); setDeleteName(""); setShowDelete(true); }}>Delete product</button></div></details><button className="btn primary" type="button" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></div></div>
    {product.sourceKind === "model" ? <ProductModelVersion key={`${product.id}:${product.sourceVersion}`} product={product} disabled={busy || dirty} onUpgraded={updated => { load(updated); setMediaRetry(value => value + 1); }} /> : null}
    {error ? <div className="product-feedback product-feedback--error" role="alert" aria-atomic="true">
      <CircleAlert className="product-feedback__icon" size={24} aria-hidden="true" />
      <p>{error}</p>
      <button className="product-feedback__dismiss" type="button" aria-label="Dismiss error" onClick={() => setError("")}><X size={18} aria-hidden="true" /></button>
    </div> : null}
    {message ? <div className="product-feedback product-feedback--success" role="status" aria-atomic="true">
      <CircleCheck className="product-feedback__icon" size={24} aria-hidden="true" />
      <p>{message}</p>
      <button className="product-feedback__dismiss" type="button" aria-label="Dismiss notification" onClick={() => setMessage("")}><X size={18} aria-hidden="true" /></button>
    </div> : null}
    <div className="product-edit-grid"><div className="product-edit-main">
      <div className="box"><h3>Basic information</h3><div className="field"><label htmlFor="product-title">Title</label><input id="product-title" className="input" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></div><div className="field"><label id="product-description-label">Description</label><ProductDescriptionEditor disabled={readOnly} key={`${product.id}:${product.sourceId}:${product.sourceVersion}:${descriptionEditorVersion}`} initialHtml={descriptionHtml ?? plainDescriptionHtml(description)} onChange={(html, text) => { setDescriptionHtml(html); setDescription(text); }} /></div></div>
      <ProductMediaEditor sourceMedia={mediaLoading || product.sourceKind === "manual" ? [] : sourceMedia} loadingSource={mediaLoading} sourceError={mediaLoading ? "" : mediaError} onRefreshSource={product.sourceKind !== "manual" ? () => setMediaRetry(current => current + 1) : undefined} mediaPreferences={mediaPreferences} onMediaPreferencesChange={setMediaPreferences} title={title} imageIds={imageIds} sourceImage={sourceImage} sourceImageHidden={sourceImageHidden} busy={busy} onImagesChange={setImageIds} onSourceImageHiddenChange={setSourceImageHidden} onUpload={uploadImages} />
      <ProductCategory categories={categories} categoryIds={categoryIds} onCategoriesChange={setCategoryIds} />
      <div className={`box product-variants-card${hasPrintineDetails ? " product-variants-card--model" : ""}`}>
        <div className="product-variants-card__head"><h3>Variants</h3><span>{variants.length} variant{variants.length === 1 ? "" : "s"}</span></div>
        {options.length ? product.sourceKind === "manual" ? options.map((option, optionIndex) => <div className="option-card" key={`${optionIndex}-${option.name}`}><div className="field"><label>Option name</label>{product.sourceKind === "manual" ? <input className="input" value={option.name} onChange={(event) => applyManualOptions(options.map((item, index) => index === optionIndex ? { ...item, name: event.target.value } : item))} /> : <div className="product-readonly-field">{option.name}</div>}</div><div className="field"><label>Option values{option.name.toLowerCase() === "color" ? " · Color Hex on Color values" : ""}</label><div className="product-option-values">{option.values.map((value, valueIndex) => <span className="product-option-chip" key={`${valueIndex}-${value.value}`}>{value.colorHex ? <span className="product-color-dot" style={{ background: value.colorHex }} /> : null}{value.value}{product.sourceKind === "manual" && option.name.toLowerCase() === "color" ? <input type="color" aria-label={`Color for ${value.value}`} value={value.colorHex || "#888888"} onChange={(event) => applyManualOptions(options.map((item, index) => index === optionIndex ? { ...item, values: item.values.map((entry, i) => i === valueIndex ? { ...entry, colorHex: event.target.value } : entry) } : item))} /> : null}{product.sourceKind === "manual" ? <button type="button" aria-label={`Remove ${value.value}`} onClick={() => applyManualOptions(options.map((item, index) => index === optionIndex ? { ...item, values: item.values.filter((_, i) => i !== valueIndex) } : item))}>×</button> : null}</span>)}{product.sourceKind === "manual" ? <><input className="input" aria-label={`New value for ${option.name}`} placeholder="+ Add value" value={optionDrafts[optionIndex] || ""} onChange={(event) => setOptionDrafts((current) => ({ ...current, [optionIndex]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addOptionValue(optionIndex); } }} /><button className="btn" type="button" onClick={() => addOptionValue(optionIndex)}>+ Add value</button></> : null}</div></div>{product.sourceKind === "manual" ? <button className="btn" type="button" onClick={() => applyManualOptions(options.filter((_, i) => i !== optionIndex))}>Remove option</button> : null}</div>) : <div className="product-variant-source-options">{options.map(option => <div key={option.name}><strong>{option.name}</strong><div className="product-option-values">{option.values.map(value => <span className="product-option-chip" key={value.value}>{value.colorHex ? <span className="product-color-dot" style={{ background: value.colorHex }} /> : null}{value.value}</span>)}</div></div>)}</div> : <p className="muted">{product.sourceKind === "model" ? "Printine has not supplied option values for this Model." : product.sourceKind === "design_product" ? "This approved design work has one store SKU." : "No options yet. Add an option to generate combinations, or keep one Default SKU."}</p>}
        {product.sourceKind === "manual" ? <button className="btn" type="button" onClick={() => applyManualOptions([...options, { name: "Option", values: [] }])}>+ Add another option</button> : null}
        <ProductVariantBulkEditor selectedIds={selectedIds} total={variants.length} packaging={hasPrintineDetails && modelPresentation !== null} busy={busy} notice={variantBulkNotice} onSelectAll={() => setSelectedVariantIds(variants.map(variant => variant.id))} onClear={() => setSelectedVariantIds([])} onApply={applyVariantEdit} />
        <div className="product-variants-scroll">
          <div className={`product-variant-grid product-variant-grid--selectable product-variant-heading${hasPrintineDetails ? " product-variant-grid--with-details" : ""}`}>
            <input ref={selectAllVariants} className="product-variant-checkbox" type="checkbox" aria-label="Select all variants" disabled={busy || !variants.length} checked={variants.length > 0 && selectedIds.length === variants.length} onChange={event => setSelectedVariantIds(event.target.checked ? variants.map(variant => variant.id) : [])} />
            <b>Variant</b><b>Store SKU</b><b>Price <span>USD</span></b><b>Compare-at <span>USD</span></b><b>Status</b>{hasPrintineDetails ? <span className="product-variant-details-heading">Details</span> : null}
          </div>
          {variants.map((variant, index) => {
            const sizeRow = modelPresentation?.sizeChart.find((row) => row.variantId === variant.id);
            const sourceVariant = variant.sourceVariantId ? modelSourceVariants.get(variant.sourceVariantId) : null;
            const expanded = expandedVariantIds.includes(variant.id);
            return <div className={`product-variant-entry${selectedIds.includes(variant.id) ? " product-variant-entry--selected" : ""}`} key={variant.id}>
              <div className={`product-variant-grid product-variant-grid--selectable${hasPrintineDetails ? " product-variant-grid--with-details" : ""}`}>
                <input className="product-variant-checkbox" type="checkbox" aria-label={`Select variant ${index + 1}: ${variant.title}`} checked={selectedIds.includes(variant.id)} disabled={busy} onChange={event => setSelectedVariantIds(current => event.target.checked ? [...current, variant.id] : current.filter(item => item !== variant.id))} />
                <div>{product.sourceKind === "manual" && options.length ? <span>{variant.title}</span> : <input className="input" aria-label={`Store display name for variant ${index + 1}`} maxLength={120} value={variant.title} onChange={(event) => setVariant(index, { title: event.target.value })} />}</div>
                <input className="input" aria-label={`SKU ${index + 1}`} title={variant.sku} value={variant.sku} onChange={(event) => setVariant(index, { sku: event.target.value })} />
                <input className="input" aria-label={`Price ${index + 1}`} inputMode="decimal" placeholder="—" value={prices[variant.id] ?? ""} onChange={(event) => setPrices((current) => ({ ...current, [variant.id]: event.target.value }))} />
                <input className="input" aria-label={`Compare-at price ${index + 1}`} inputMode="decimal" placeholder="—" value={comparePrices[variant.id] ?? ""} onChange={(event) => setComparePrices((current) => ({ ...current, [variant.id]: event.target.value }))} />
                <select aria-label={`Variant status ${index + 1}`} value={variant.status} onChange={(event) => setVariant(index, { status: event.target.value as "active" | "draft" })}><option value="active">Active</option><option value="draft">Draft</option></select>
                {hasPrintineDetails ? <button className="product-variant-details-toggle" type="button" aria-label={`Packaging and Printine details for ${variant.title}`} title="Packaging and Printine details" aria-expanded={expanded} aria-controls={`variant-measurements-${variant.id}`} onClick={() => toggleVariantDetails(variant.id)}><ChevronDown size={17} aria-hidden="true" /></button> : null}
              </div>
              {hasPrintineDetails && expanded ? <div className="product-variant-measurements" id={`variant-measurements-${variant.id}`}>
                <div className="product-variant-measurements__head"><h4>Packaging measurements</h4>{product.sourceKind === "model" ? <span>Printine cost <b>{modelDetails ? sourceCost(sourceVariant?.salePrice ?? null, sourceVariant?.saleCurrency ?? "CNY") : "Source unavailable"}</b></span> : <span>Store values</span>}</div>
                <div className="product-model-size-fields">{measurementFields.map((field) => <label key={field.key}><span>{field.label} ({field.unit})</span><input className="input" inputMode="decimal" aria-label={`${field.label} in ${field.unit} for ${variant.title}`} value={sizeRow?.[field.key] ?? ""} placeholder="—" disabled={!modelPresentation} onChange={(event) => setMeasurement(variant.id, field.key, event.target.value)} /></label>)}</div>
                <p className="muted">{product.sourceKind === "design_product" ? "Enter confirmed package measurements, or copy a model reference below. Blank means unknown." : "Blank measurements mean unknown. Printine cost is read-only."}</p>
                {variant.sourceVariantId ? <div className="product-variant-source-link"><span>Printine variant</span><b>{Object.values(variant.optionValues).join(" / ") || "—"}</b><code>{variant.sourceVariantId}</code></div> : null}
              </div> : null}
            </div>;
          })}
          {!variants.length ? <p className="muted">Add values to generate variants.</p> : null}
        </div>
        <div className="product-variants-card__footer"><p className="muted">{product.sourceKind === "model" && !sourceHasVariants ? "This Model has no Printine variants. Default is a local store SKU with no remote variant ID." : product.sourceKind === "manual" ? "Variants follow the option combinations. Save the product to keep your changes." : "Changing store SKUs keeps the Printine connection."}{hasPrintineDetails ? " Open row details for packaging and Printine information." : ""}</p>{product.sourceKind === "model" && modelDetails ? <button className="btn" type="button" onClick={resetMeasurements}>Reset measurements</button> : null}</div>
        {product.sourceKind !== "manual" && variants.some(variant => !(prices[variant.id] ?? "").trim()) ? <p className="muted product-model-missing-price" role="status">{product.sourceKind === "design_product" ? "Default pricing is unavailable: Printine has not supplied a complete designer-inclusive SKU cost for this Design Work. The associated Model price cannot confirm designer fees. Enter a confirmed USD selling price manually." : "One or more SKUs have no default selling price. Save default pricing rules and confirm complete CNY source costs for future imports, or enter USD selling prices manually here."} <Link href="/admin/settings/pricing">Review default pricing</Link>. Defaults never overwrite existing merchant prices.</p> : null}
        {product.sourceKind === "model" && modelDetails?.variants.some((variant) => variant.salePrice === null) ? <p className="muted product-model-missing-price">Printine has not published a source price for one or more variants. Add it in Mockup Studio, publish a new Model version, then replace this Model here.</p> : null}
      </div>
      {product.sourceKind === "design_product" ? <DesignModelReference details={modelDetails} error={modelDetailsError} busy={busy || variants.length !== 1} onCopyPackaging={copyDesignPackaging} /> : null}
      <ProductAttributesEditor sourceKind={product.sourceKind} value={productAttributes} onChange={setProductAttributes} sourceDetails={modelDetails} onSave={save} busy={busy} saveError={error} />
      <div className="box">
        <h3>Print-on-Demand {product.sourceKind === "manual" ? <Tag>Off</Tag> : <Tag tone="green">Enabled</Tag>}</h3>
        {product.sourceKind === "manual" ? <p className="muted">This is a regular store product with no Printine source.</p> : <>
          <p className="muted">{product.sourceKind === "model" ? "One published Printine Model is connected to this product." : "This product is linked to an approved design work."}</p>
          <div className="selected-model"><div className="modelimg"><img src={sourceImage || ""} alt="" onError={event => { event.currentTarget.hidden = true; }} /></div><div><b>{product.title}</b><div className="muted">{product.sourceId} · version {product.sourceVersion}</div><div className="product-source-meta">{modeLabel[product.customizationMode]} · {sourceHasVariants ? `${variants.length} Printine variants` : product.sourceKind === "design_product" ? "1 store SKU · model reference below" : "No Printine variants"}</div></div>
            {product.sourceKind === "model" ? <button className="btn" type="button" onClick={() => setModelPickerOpen(true)}>Change model</button> : <button className="btn" type="button" disabled={busy} onClick={refreshDesignSource}>Refresh work</button>}
          </div>

        </>}
      </div>
      <ProductSearchListing title={title} description={description} slug={slug} seoTitle={seoTitle} seoDescription={seoDescription} busy={busy} onSlugChange={setSlug} onSeoTitleChange={setSeoTitle} onSeoDescriptionChange={setSeoDescription} onSave={save} />
    </div><aside className="product-edit-side">
      <div className="box"><h3>Status</h3><select aria-label="Product status" value={status} onChange={(event) => setStatus(event.target.value as "draft" | "published")}><option value="draft">Draft</option><option value="published">Published</option></select><p className="muted">Active variants need prices before publishing.</p></div>
      {hasPrintineDetails ? <ProductModelDetails key={`${product.sourceAppId}:${product.sourceEnvironment}:${product.sourceId}:${product.sourceVersion}:${product.variants.map((variant) => variant.id).join(":")}`} product={product} value={modelPresentation} onChange={setModelPresentation} onDetailsChange={setModelDetails} onDetailsError={setModelDetailsError} onAttributesPreset={setProductAttributes} /> : null}
      <ProductOrganization collections={collections} collectionIds={collectionIds} onCollectionsChange={setCollectionIds} onCreateCollection={createCollection} tags={tags} onTagsChange={setTags} />
    </aside></div>
    {showDelete ? <div className="product-delete-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setShowDelete(false); }}><div className="product-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="product-delete-title" onKeyDown={(event) => { if (event.key === "Escape" && !busy) setShowDelete(false); }}><h2 id="product-delete-title">Delete product?</h2><p>This permanently deletes <b>{product.title}</b>. Type its exact name to confirm.</p><label htmlFor="product-delete-confirm">Product name</label><input id="product-delete-confirm" className="input" autoFocus value={deleteName} onChange={(event) => setDeleteName(event.target.value)} /><div className="product-delete-dialog__actions"><button className="btn" type="button" disabled={busy} onClick={() => setShowDelete(false)}>Cancel</button><button className="btn product-delete-dialog__confirm" type="button" disabled={busy || deleteName !== product.title} onClick={remove}>{busy ? "Deleting…" : "Delete permanently"}</button></div></div></div> : null}
    {product.sourceKind === "model" ? <ProductModelPicker open={modelPickerOpen} product={product} onClose={() => setModelPickerOpen(false)} onChanged={(updated) => { load(updated); setMessage("Model changed. Old variants and prices were cleared; review and set prices before publishing."); }} /> : null}
  </section>;
}
