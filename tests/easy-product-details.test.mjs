import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname, extname } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function loadModule(entry, mocks = new Map()) {
  const cache = new Map();
  function load(file) {
    if (mocks.has(file)) return mocks.get(file);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = (id) => {
      if (mocks.has(id)) return mocks.get(id);
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2)) : resolve(dirname(file), id);
      if (mocks.has(path)) return mocks.get(path);
      return load(extname(path) ? path : `${path}${path.includes("components/") ? ".tsx" : ".ts"}`);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, file);
    return mod.exports;
  }
  return load(resolve(entry));
}
const helpers = loadModule("lib/easy-product-details.ts");
const box = { lengthCm: 32, widthCm: 8, heightCm: 8, weightGrams: 370, volumeCm3: 2048 };
const product = (extra = {}) => ({ id: "store-product", slug: "umbrella", sourceKind: "design_product", customizationMode: "easy_customize",
  sourceId: "work", sourceVersion: 3, sourceModelId: "model", sourceAppId: "app", sourceEnvironment: "development",
  productAttributes: null, modelPresentation: null, options: [], variants: [{ id: "local-sku", sourceVariantId: null, title: "Default", optionValues: {}, status: "active", priceCents: 2600 }],
  status: "published", title: "Designed umbrella", description: "", descriptionHtml: null, categoryIds: [], collectionIds: [], tags: [],
  imageIds: [], imageUrls: [], sourceImageHidden: false, ...extra });
const source = (extra = {}) => ({ id: "work", revision: 3, mode: "easy_customize", modelId: "model", modelVersion: 7,
  model: { id: "model", frozenVersion: 7, name: "Umbrella", specifications: [{ name: "Size", values: ["ONESIZE"] }],
    variants: [{ id: "model-size", name: "ONESIZE", optionValues: { Size: "ONESIZE" }, packaging: box, salePrice: 5400 }],
    material: "Polyester", productionProcess: "Transfer print", productionDaysMin: 5, productionDaysMax: 7,
    attributes: [{ code: "handling", label: "Handling", unit: null, value: "Ordinary goods" }] },
  customizationContext: { available: true, editable: true, url: "/v1/design-products/work/customization-context?revision=3" }, ...extra });

test("Easy details use the approved frozen model without inventing a store variant binding", () => {
  const item = product(); const before = structuredClone(item);
  const result = helpers.productDetailPresentation(item, source());
  assert.equal(result.productionTime, "5–7 days");
  assert.deepEqual(result.specifications, [{ name: "Size", values: ["ONESIZE"] }]);
  assert.deepEqual(result.modelPackageRows, [{ id: "model-size", title: "ONESIZE", size: box }]);
  assert.deepEqual(result.sizeRows, [{ id: "local-sku", title: "Default", size: null }]);
  assert.ok(result.attributes.some((row) => row.value === "Polyester"));
  assert.equal("salePrice" in result, false);
  assert.equal("variants" in result, false);
  assert.deepEqual(item, before);
});

test("merchant estimates, explicit empty attributes and package values take precedence", () => {
  const overridden = product({ productAttributes: [], modelPresentation: { productionDaysMin: 2, productionDaysMax: null,
    sizeChart: [{ variantId: "local-sku", ...box, weightGrams: 450 }] } });
  const result = helpers.productDetailPresentation(overridden, source());
  assert.deepEqual(result.attributes, []);
  assert.equal(result.productionTime, "2 days");
  assert.equal(result.sizeRows[0].size.weightGrams, 450);
  const hidden = helpers.productDetailPresentation(product({ modelPresentation: { productionDaysMin: null, productionDaysMax: null, sizeChart: [] } }), source());
  assert.equal(hidden.productionTime, null);
});

test("missing or inconsistent frozen work identity cannot fall back to current model data", () => {
  for (const remote of [source({ model: null }), source({ revision: 4 }), source({ mode: "ready_to_buy" }), source({ modelId: "other" }),
    source({ modelVersion: 8 }), source({ model: { ...source().model, id: "other" } }), source({ model: { ...source().model, frozenVersion: 0 } })]) {
    const result = helpers.productDetailPresentation(product(), { ...remote, attributes: [{ code: "latest", label: "Latest", unit: null, value: "Do not use" }], productionDaysMin: 1 });
    assert.equal(result.frozenModel, null);
    assert.deepEqual(result.attributes, []);
    assert.deepEqual(result.specifications, []);
    assert.equal(result.productionTime, null);
  }
});

test("Full Custom packaging mapping and Ready to buy presentation keep existing behavior", () => {
  const full = product({ sourceKind: "model", customizationMode: "full_custom", sourceId: "model", sourceVersion: 7,
    variants: [{ id: "local-sku", title: "Small", sourceVariantId: "model-size" }] });
  const result = helpers.productDetailPresentation(full, { productionDaysMin: 4, productionDaysMax: 6, material: "Cotton", variants: [{ id: "model-size", packaging: box }] });
  assert.equal(result.productionTime, "4–6 days");
  assert.deepEqual(result.sizeRows[0].size, box);
  assert.equal(result.attributes[0].value, "Cotton");
  assert.equal(helpers.productDetailPresentation(product({ customizationMode: "ready_to_buy" }), source()).frozenModel, null);
});

function page(remote, item = product()) {
  const empty = () => null;
  const mocks = new Map([
    ["next/link", ({ href, children, ...props }) => createElement("a", { href, ...props }, children)],
    ["next/headers", { cookies: async () => ({ get: () => undefined }) }],
    ["next/navigation", { notFound: () => { throw new Error("not found"); }, redirect: () => { throw new Error("unexpected redirect"); } }],
    [resolve("lib/server/printine"), { connectionStatus: () => ({ connected: true, appId: "app", environment: "development" }), printineRequest: async () => ({ json: async () => remote }) }],
    [resolve("lib/server/products"), { availablePublishedProduct: async () => item, availablePublishedProducts: async () => [item], getProduct: () => item, publishedStorefrontProduct: () => null }],
    [resolve("lib/server/auth"), { ADMIN_COOKIE: "admin", adminFromSessionToken: () => null }],
    [resolve("lib/server/catalog"), { listCategories: () => [], listCollections: () => [] }],
    [resolve("lib/server/product-description"), { sanitizeProductDescriptionHtml: (html) => html }],
    [resolve("lib/storefront-products"), { storefrontProduct: () => ({ imageUrl: null }) }],
    [resolve("lib/product-media"), { mergeProductMedia: () => [], sourceMediaForProduct: () => [], uploadedMedia: () => [] }],
    [resolve("lib/seo"), { NO_INDEX: {}, pageMetadata: () => ({}) }],
    [resolve("components/StoreProductGallery"), { StoreProductGallery: empty }],
    [resolve("components/EasyCustomProductGallery"), { EasyCustomProductGallery: empty }],
    [resolve("components/ManualProductPurchase"), { ManualProductPurchase: empty }],
    [resolve("components/PrintineCustomizationPicker"), { PrintineCustomizationPicker: empty }],
    [resolve("components/FullCustomProductState"), { FullCustomProductGallery: empty, FullCustomProductState: ({ children }) => children }],
  ]);
  return loadModule("app/(store)/products/printine/[id]/page.tsx", mocks).default({ params: Promise.resolve({ id: "umbrella" }), searchParams: Promise.resolve({}) });
}

const customization = { fields: [{ layer_id: "name", type: "text", label: "Your name", max_length: 20, permissions: { edit: true } }] };
test("Easy page SSR shows real store price and small editor metadata, never the editable design document", async () => {
  const html = renderToStaticMarkup(await page(source({ customization, design_data: { secret: "LARGE_EDITABLE_DOCUMENT" }, designReference: { vector: "LARGE_EDITABLE_DOCUMENT" } })));
  for (const text of ["$26.00", 'role="group" aria-label="Size"', "ONESIZE", "Add to bag", "5–7 days", "Polyester", "Transfer print", "Model size &amp; package reference", 'data-variant-id="local-sku"', 'data-work-revision="3"', 'data-model-version="7"', 'data-customization-context-url="/api/store/customization-context?productId=store-product&amp;variantId=local-sku&amp;modelVariantId=model-size"']) assert.ok(html.includes(text), text);
  for (const text of ["Loading design…", "Personalize this design", "Free Personalization", "easy-custom-product__panel"]) assert.ok(!html.includes(text), text);
  assert.match(html, /class="printine-store-detail__grid"><div class="printine-store-detail__media">/);
  assert.ok(!html.includes("<textarea")); // Actual controls come from the loaded design, not catalog placeholders.
  for (const text of ["next phase", "$54.00", "LARGE_EDITABLE_DOCUMENT", "/v1/design-products/work/customization-context", 'data-variant-id="model-size"']) assert.ok(!html.includes(text), text);
});

test("unavailable Easy data shows specifications but no pretend editable controls", async () => {
  const html = renderToStaticMarkup(await page(source({ customization, customizationContext: { available: false, reason: "template_unavailable" } })));
  assert.ok(html.includes("$26.00"));
  assert.ok(html.includes("ONESIZE"));
  assert.ok(html.includes('data-customization-available="false"'));
  assert.ok(html.includes("Personalization data is unavailable"));
  assert.ok(!html.includes("<textarea"));
  assert.ok(!html.includes('type="file"'));
  assert.ok(!html.includes('type="color"'));
});

test("approved model configurations become selectable without inventing priced store SKUs", async () => {
  const remote = source({ customization });
  remote.model.specifications = [{ name: "Size", values: ["Small", "Large"] }];
  remote.model.variants = [
    { id: "remote-small", name: "Small", optionValues: { Size: "Small" }, packaging: box },
    { id: "remote-large", name: "Large", optionValues: { Size: "Large" }, packaging: { ...box, weightGrams: 500 } },
  ];
  const html = renderToStaticMarkup(await page(remote));
  assert.match(html, /aria-pressed="true"[^>]*>Small<\/button>/);
  assert.match(html, /aria-pressed="false"[^>]*>Large<\/button>/);
  assert.ok(html.includes('data-variant-id="local-sku"'));
  assert.ok(html.includes("$26.00"));
  assert.ok(!html.includes("Model specifications"));
  assert.ok(!html.includes('variantId=remote-small'));
  assert.ok(!html.includes('variantId=remote-large'));
});

test("catalog rule permissions do not drive the lazy-loaded customConfig controls", async () => {
  for (const editable of [false, undefined]) {
    const html = renderToStaticMarkup(await page(source({ customization, customizationContext: { available: true, editable, reason: "unknown_layer_id: private-template-id" } })));
    assert.ok(html.includes("$26.00"));
    assert.ok(html.includes("ONESIZE"));
    for (const text of ["Loading design…", "Personalize this design", "Free Personalization", "easy-custom-product__panel"]) assert.ok(!html.includes(text), text);
    assert.ok(html.includes('data-customization-available="true"'));
    assert.ok(!html.includes('data-customization-editable='));
    assert.ok(!html.includes("<textarea"));
    assert.ok(!html.includes('type="file"'));
    assert.ok(!html.includes("private-template-id"));
  }
});
