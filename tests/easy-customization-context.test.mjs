import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import ts from "typescript";

function fixture() {
  const url = id => `/v1/design-products/work/customization-assets/${id}.webp?revision=4`;
  const state = {
    product: { id: "product", status: "published", sourceKind: "design_product", customizationMode: "easy_customize", sourceId: "work",
      sourceVersion: 4, sourceModelId: "model", sourceAppId: "app", sourceEnvironment: "development", title: "My umbrella", currency: "USD",
      imageUrls: [], sourceImageHidden: false, variants: [{ id: "store-default", title: "Default", sku: "MERCHANT-SKU", status: "active", sourceVariantId: null, priceCents: 2600 }] },
    connection: { connected: true, appId: "app", environment: "development" }, requests: [],
    response: { schemaVersion: 1, workId: "work", revision: 4, mode: "easy_customize", modelId: "model", modelVersion: 2, editable: true,
      model: { id: "model", frozenVersion: 2, specifications: [{ name: "Size", values: ["S", "L"] }] },
      manifest: { id: "model", version: 2, variants: [{ id: "model-small" }, { id: "model-large" }],
        placements: [{ id: "front", widthMm: 100, heightMm: 200, maskAssetId: "mask", maskUrl: url("mask") }],
        assetFiles: { mask: { fileName: "mask.webp" }, background: { fileName: "background.webp" }, printable: { fileName: "printable.webp" } },
        views: [{ id: "studio", name: "Studio", sourceAssetId: "background", sourceUrl: url("background"), layers: [
          { id: "bg", role: "background", assetId: "background", assetUrl: url("background"), frame: { x: 0, y: 0, width: 500, height: 500 } },
          { id: "print", role: "printable", placementId: "front", assetId: "printable", assetUrl: url("printable"), frame: { x: 1, y: 2, width: 200, height: 400 } }] }] },
      designReference: { schemaVersion: 1, modelId: "model", modelVersion: 2, design_data: { front: { objects: [
        { id: "text-1", type: "textbox", text: "彩虹 🌈", left: 123.456789, customConfig: { moveable: false } },
        { id: "image-1", type: "image", src: url("artwork"), originSrc: url("artwork"), source: { kind: "artwork", artworkId: "approved-art" } }] } }, is_partially_customized: 1 },
      customization: { fields: [{ layer_id: "text-1", placementId: "front", type: "text", label: "Name", permissions: { edit: true, move: false }, max_length: 50 }] },
      assets: [{ id: "artwork", role: "artwork", mime: "image/webp", url: url("artwork") }] },
  };
  const cache = new Map();
  const database = {prepare: () => ({get: () => ({encrypted_key: state.credential ?? "key"})})};
  class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const target = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (target === resolve("lib/server/db.ts")) return {getDb: () => database};
      if (target === resolve("lib/server/products.ts")) return { getProduct: id => id === "product" ? state.product : null };
      if (target === resolve("lib/server/printine.ts")) return { PrintineApiError: ApiError, connectionStatus: () => state.connection,
        printineRequest: async path => { state.requests.push(path); state.afterFetch?.();
          if (state.responseGate) await state.responseGate.promise;
          return path.includes("/customization-context?") ? Response.json(structuredClone(state.response)) : new Response("image-bytes", { headers: { "content-type": "image/webp" } }); } };
      return load(target);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { state, api: load(resolve("lib/server/easy-customization-context.ts")), load };
}

const flush = () => new Promise(done => setImmediate(done));
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

test("deferred real Model selection overlaps template I/O without binding the store SKU", async () => {
  const { state, api } = fixture(), selection = deferred();
  const reading = api.easyCustomizationContext("product", "store-default", selection.promise);
  assert.equal(state.requests.length, 1, "template request begins before metadata resolves");
  selection.resolve("model-large");
  const result = await reading;
  assert.equal(result.modelVariantId, "model-large");
  assert.equal(result.store.sourceVariantId, null);
  assert.equal(result.capabilities.checkout, true, "the normal validated specification decides checkout capability");
  assert.equal(state.requests.length, 1);
});

test("deferred choices keep the same unknown-variant and explicit SKU binding checks as strings", async () => {
  const unknown = fixture();
  await assert.rejects(unknown.api.easyCustomizationContext("product", "store-default", Promise.resolve("unknown")), /unavailable/);
  const bound = fixture(); bound.state.product.variants[0].sourceVariantId = "model-small";
  await assert.rejects(bound.api.easyCustomizationContext("product", "store-default", Promise.resolve("model-large")), /does not match/);
});

test("early metadata rejection is observed while template I/O is pending, including a locally rejected request", async () => {
  const f = fixture(), selection = deferred(), network = deferred(); f.state.responseGate = network;
  const rejected = assert.rejects(f.api.easyCustomizationContext("product", "store-default", selection.promise), /metadata unavailable/);
  selection.reject(new Error("metadata unavailable"));
  await flush(); assert.equal(f.state.requests.length, 1);
  network.resolve(); await rejected;
  const local = fixture(), lateSelection = deferred(); local.state.connection.appId = "other";
  await assert.rejects(local.api.easyCustomizationContext("product", "store-default", lateSelection.promise));
  lateSelection.reject(new Error("cancelled metadata")); await flush();
  assert.equal(local.state.requests.length, 0);
});

test("approved Easy template preserves real Fabric values and separates store SKU from model references", async () => {
  const { state, api } = fixture();
  state.response.model.variants = [{ id: "model-small", name: "Small", salePrice: 777, costPrice: 888, optionValues: { Size: "S" } }];
  const optionUrl = "/v1/design-products/work/customization-assets/option.webp?revision=4";
  state.response.designReference.design_data.front.objects[1].fullSizeSrc = optionUrl;
  state.response.designReference.design_data.front.objects[1].customConfig = { options: [{ thumbnailUrl: optionUrl, value: optionUrl, fullSizeSrc: optionUrl }] };
  state.response.designReference.design_data.front.object = JSON.stringify({ objects: [{ type: "image", src: optionUrl, fullSizeSrc: optionUrl }] });
  const result = await api.easyCustomizationContext("product", "store-default", "model-large");
  assert.deepEqual(state.requests, ["/v1/design-products/work/customization-context?revision=4"]);
  assert.equal(result.productInfo.price, 26);
  assert.equal(result.store.sourceVariantId, null);
  assert.equal(result.store.sku, "MERCHANT-SKU");
  assert.equal(result.modelVariantId, "model-large");
  assert.equal(result.modelVersion, 2);
  assert.equal(result.designReference.design_data.front.objects[0].left, 123.456789);
  assert.equal(result.designReference.design_data.front.objects[0].text, "彩虹 🌈");
  assert.equal(result.designReference.design_data.front.objects[0].customConfig.moveable, false);
  assert.match(result.basePlate.areas[0].image, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.match(result.designReference.design_data.front.objects[1].src, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.match(result.designReference.design_data.front.objects[1].customConfig.options[0].thumbnailUrl, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.match(result.designReference.design_data.front.objects[1].customConfig.options[0].value, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.match(result.designReference.design_data.front.objects[1].fullSizeSrc, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.match(JSON.parse(result.designReference.design_data.front.object).objects[0].fullSizeSrc, /^\/api\/store\/easy-customization-assets\/product\//);
  assert.equal(result.basePlate.renders.length, 1);
  assert.equal(result.customization.fields[0].placementId, "front");
  assert.equal(result.capabilities.draftSave, false);
  assert.equal(result.capabilities.checkout, true);
  assert.deepEqual(result.printAreas, [{ id: "front", name: "front", widthMm: 100, heightMm: 200, maskAssetId: "mask",
    maskUrl: "/api/store/easy-customization-assets/product/mask.webp?revision=4", editorAssetId: null, editorUrl: null }]);
  assert.equal("initialDesignData" in result, false); // Do not serialize a second copy of the template.
  assert.ok(!JSON.stringify(result).includes("/api/editor/"));
  assert.equal("salePrice" in result.model.variants[0], false);
  assert.equal("costPrice" in result.model.variants[0], false);
});

test("Easy Customize uses the guided SVG without changing the pure mask or frozen geometry", async () => {
  const { state, api } = fixture();
  const placement = state.response.manifest.placements[0];
  placement.editorAssetId = "editor";
  placement.editorUrl = "/v1/design-products/work/customization-assets/print-editor.svg?revision=4";
  const result = await api.easyCustomizationContext("product", "store-default");
  assert.equal(result.basePlate.areas[0].image, "/api/store/easy-customization-assets/product/print-editor.svg?revision=4");
  assert.equal(result.basePlate.areas[0].width, 800); assert.equal(result.basePlate.areas[0].height, 1600);
  assert.equal(result.printAreas[0].editorAssetId, "editor");
  assert.equal(result.printAreas[0].editorUrl, result.basePlate.areas[0].image);
  assert.equal(result.printAreas[0].maskUrl, "/api/store/easy-customization-assets/product/mask.webp?revision=4");
  assert.equal(result.printAreas[0].maskAssetId, "mask");
  assert.ok(!JSON.stringify(result).includes("/v1/design-products/"));
});

test("Easy guided SVGs cannot bypass approved-work resource authorization", async () => {
  for (const editorUrl of ["https://api.printine.dev/v1/models/model/assets/editor.svg", "/v1/design-products/other/customization-assets/editor.svg?revision=4",
    "/v1/design-products/work/customization-assets/editor.svg?revision=5"]) {
    const { state, api } = fixture();
    Object.assign(state.response.manifest.placements[0], { editorAssetId: "editor", editorUrl });
    await assert.rejects(api.easyCustomizationContext("product", "store-default"));
  }
  const { state, api } = fixture(); Object.assign(state.response.manifest.placements[0], { editorAssetId: "editor" });
  await assert.rejects(api.easyCustomizationContext("product", "store-default"), /print-area SVG/);
});

test("unused public permission metadata remains separate from the actual design configuration", async () => {
  const { state, api } = fixture();
  state.response.editable = false; state.response.customization.fields = [];
  state.response.approvedCustomization = { fields: [{ layer_id: "missing-text", type: "text" }] };
  state.response.permissionIssues = [{ layerId: "missing-text", reason: "Layer is missing" }];
  const result = await api.easyCustomizationContext("product", "store-default");
  assert.equal(result.capabilities.approvedTemplateRead, true);
  assert.equal(result.capabilities.editable, false);
  assert.equal(result.customization.fields.length, 0);
  assert.equal(result.permissionIssues[0].layerId, "missing-text");
  assert.equal(result.designReference.design_data.front.objects.length, 2);
});
test("customization fields and editable flags are not required to retrieve the actual design", async () => {
  const { state, api } = fixture();
  delete state.response.customization; delete state.response.editable;
  const result = await api.easyCustomizationContext("product", "store-default");
  assert.equal(result.designReference.design_data.front.objects[0].customConfig.moveable, false);
  assert.equal(result.basePlate.renders.length, 1);
});

test("wrong App, unpublished products and unknown local variants cannot fetch an approved template", async () => {
  for (const change of [s => s.connection.appId = "other", s => s.connection.environment = "production",
    s => s.product.status = "draft", s => s.product.customizationMode = "ready_to_buy"]) {
    const { state, api } = fixture(); change(state);
    await assert.rejects(api.easyCustomizationContext("product", "store-default"));
    assert.equal(state.requests.length, 0);
  }
  const { state, api } = fixture();
  await assert.rejects(api.easyCustomizationContext("product", "unknown")); assert.equal(state.requests.length, 0);
});

test("changed approved revision, model geometry and variant identities fail rather than defaulting to another design", async () => {
  for (const change of [s => s.response.revision++, s => s.response.workId = "other-work", s => s.response.modelId = "other-model",
    s => s.response.manifest.version++, s => s.response.designReference.modelVersion++, s => s.response.manifest.placements[0].widthMm = 0]) {
    const { state, api } = fixture(); change(state);
    await assert.rejects(api.easyCustomizationContext("product", "store-default"));
  }
  const { api } = fixture(); await assert.rejects(api.easyCustomizationContext("product", "store-default", "unknown-model-variant"));
});

test("Model specification choices cannot override a priced SKU's explicit binding", async () => {
  const {state,api}=fixture(); state.product.variants[0].sourceVariantId="model-small";
  await assert.rejects(api.easyCustomizationContext("product","store-default","model-large"),/does not match/);
  const result=await api.easyCustomizationContext("product","store-default","model-small");
  assert.equal(result.modelVariantId,"model-small"); assert.equal(result.store.variantId,"store-default");
});

test("reconnection during loading and unauthorized resource URLs are rejected", async () => {
  const changed = fixture(); changed.state.afterFetch = () => changed.state.connection.appId = "other";
  await assert.rejects(changed.api.easyCustomizationContext("product", "store-default"));
  for (const src of ["https://private.invalid/original.png", "/api/editor/images/author-image", "/v1/design-products/another/customization-assets/x.webp?revision=4",
    "/v1/design-products/work/customization-assets/x.webp?revision=5"]) {
    const { state, api } = fixture(); state.response.designReference.design_data.front.objects[1].src = src;
    await assert.rejects(api.easyCustomizationContext("product", "store-default"));
  }
});

test("resource proxy streams approved bytes and enforces publication, resource path and work revision", async () => {
  const { state, load } = fixture();
  const route = load(resolve("app/api/store/easy-customization-assets/[productId]/[...path]/route.ts"));
  const get = (revision = "4", path = ["artwork.webp"]) => route.GET(new Request(`https://shop.invalid/image?revision=${revision}`), { params: Promise.resolve({ productId: "product", path }) });
  const good = await get(); assert.equal(good.status, 200); assert.equal(await good.text(), "image-bytes");
  assert.equal(good.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal((await get("3")).status, 404);
  assert.equal((await get("4", [".."])).status, 404);
  state.product.status = "draft"; assert.equal((await get()).status, 404);
  assert.equal(state.requests.length, 1);
});


test("cart save can reuse the recently validated editor template, but checkout and public reads always revalidate", async () => {
  const {state,api}=fixture();
  await api.easyCustomizationContext("product","store-default");
  const one=await api.easyCustomizationContext("product","store-default","model-small",{reuseTemplateForCart:true});
  assert.equal(state.requests.length,1);
  one.designReference.design_data.front.objects[0].text="changed locally";
  const two=await api.easyCustomizationContext("product","store-default","model-small",{reuseTemplateForCart:true});
  assert.equal(two.designReference.design_data.front.objects[0].text,"彩虹 🌈");
  await api.easyCustomizationContext("product","store-default","model-small");
  assert.equal(state.requests.length,2,"checkout never consumes the cart-only cache");
  state.credential="rotated";
  await api.easyCustomizationContext("product","store-default",undefined,{reuseTemplateForCart:true});
  assert.equal(state.requests.length,3);
  state.product.status="draft";
  await assert.rejects(api.easyCustomizationContext("product","store-default",undefined,{reuseTemplateForCart:true}),/unavailable/);
});


test("cart template reuse expires rather than prolonging stale validation",async t=>{
  const {state,api}=fixture();const now=Date.now();
  t.mock.method(Date,"now",()=>now);
  await api.easyCustomizationContext("product","store-default");
  t.mock.method(Date,"now",()=>now+120001);
  await api.easyCustomizationContext("product","store-default",undefined,{reuseTemplateForCart:true});
  assert.equal(state.requests.length,2);
});
