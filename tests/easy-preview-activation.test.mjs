import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function load(entry, mocks = new Map()) {
  const cache = new Map();
  function module(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (mocks.has(id)) return mocks.get(id);
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2)) : resolve(dirname(file), id);
      if (mocks.has(path)) return mocks.get(path);
      return module(`${path}${path.includes("components/") ? ".tsx" : ".ts"}`);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText, file);
    return mod.exports;
  }
  return module(resolve(entry));
}

// Run provider transitions without DOM, Fabric, workers or network access.
function hooks() {
  const cells = []; let cursor = 0;
  return { reset: () => { cursor = 0; }, react: {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === "function" ? initial() : initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect() {},
  } };
}
const approved = () => ({ workId: "work", revision: 3, modelId: "model", modelVersion: 7, modelVariantId: "small",
  store: { productId: "product", variantId: "sku" }, previewViews: [{ viewId: "front", renderId: 1, name: "Front" }],
  basePlate: { areas: [{ name: "front" }], renders: [{ id: 1, render_areas: [] }] },
  designReference: { background_customized: { enable: true, palette: true }, design_data: { front: { color: "", objects: [
    { id: "photo", type: "image", src: "/old", left: 0, top: 0, customConfig: { moveable: true, options: [{ value: "/old" }, { value: "/new" }] } },
    { id: "text", type: "i-text", text: "Alice", customConfig: { maxCount: 20 } },
  ] } } } });
function provider() {
  const runtime = hooks(), context = approved();
  const originalState = runtime.react.useState;
  // The provider's loaded context is the third state cell. The request effect is deliberately not run.
  let count = 0;
  runtime.react.useState = initial => originalState(count++ === 2 ? { variantId: "sku", modelVariantId: "small", data: context } : initial);
  const { EasyCustomProductState } = load("components/EasyCustomProductState.tsx", new Map([["react", runtime.react]]));
  const read = () => {
    runtime.reset(); count = 0;
    return EasyCustomProductState({ productId: "product", workId: "work", workRevision: 3, modelId: "model", modelVersion: 7,
      initialVariantId: "sku", initialModelVariantId: "small", modelVariantIds: ["small", "large"], available: true }).props.value;
  };
  return { read, context };
}
test("loading approved design and changing model specification do not activate rendering", () => {
  const { read } = provider(); let state = read();
  assert.equal(state.loading, false); assert.equal(state.hasDesignChanges, false); assert.equal(state.preparingText, false);
  state.chooseModelVariant("large"); state = read();
  assert.equal(state.revision, 1); assert.equal(state.hasDesignChanges, false);
});
test("unchanged image, unchanged background and opening Move do not activate rendering", async () => {
  const { read } = provider(); let state = read();
  await state.patch(state.fields[0], { src: "/old" }); state.setBackground(""); state.move(state.fields[0]); state = read();
  assert.ok(state.moving); assert.equal(state.revision, 0); assert.equal(state.hasDesignChanges, false);
});
test("a configured image change or background change activates rendering", async () => {
  const image = provider(); let state = image.read();
  await state.patch(state.fields[0], { src: "/new", originSrc: "/new", fullSizeSrc: "/new" }); state = image.read();
  assert.equal(state.hasDesignChanges, true); assert.equal(state.revision, 1); assert.equal(state.designData.front.objects[0].src, "/new");
  const background = provider(); state = background.read(); state.setBackground("#123456"); state = background.read();
  assert.equal(state.hasDesignChanges, true); assert.equal(state.designData.front.color, "#123456");
});
test("the first text edit waits for lazy text fitting before committing its modified design", async () => {
  const { read } = provider(); let state = read(); let calls = 0;
  const editing = state.patch(state.fields[1], { text: "Bob" }); state = read();
  assert.equal(state.preparingText, true); assert.equal(state.pendingChanges, 1); assert.equal(state.hasDesignChanges, false);
  state.connectRenderer({ updateText: async (object, changes) => { calls++; assert.equal(object.text, "Alice"); assert.equal(changes.text, "Bob"); return { scaleX: .8, scaleY: .8 }; } });
  await editing; state = read();
  assert.equal(calls, 1); assert.equal(state.preparingText, false); assert.equal(state.pendingChanges, 0); assert.equal(state.hasDesignChanges, true);
  assert.equal(state.designData.front.objects[1].text, "Bob"); assert.equal(state.designData.front.objects[1].scaleX, .8);
});
test("original preview is usable without a renderer, then is invalidated by the first edit", () => {
  const { read } = provider(); let state = read();
  state.captureOriginalPreview("sku", 0, "front", "/api/store/product-media/product/view:front"); state = read();
  assert.equal(state.preview.url, "/api/store/product-media/product/view:front"); assert.equal(state.rendererRef.current, null);
  state.setBackground("#123456"); state = read(); assert.equal(state.preview, null);
  const blob = new Blob(["preview"], { type: "image/png" }); state.capturePreview("sku", state.revision, "front", blob); state = read();
  assert.equal(state.preview.blob, blob); assert.equal(state.preview.url, undefined);
});
test("new untouched variants do not inherit another variant's rendering activation", () => {
  const { read } = provider(); let state = read(); state.setBackground("#123456"); state = read();
  state.choose("other"); state = read(); assert.equal(state.hasDesignChanges, false);
  state.choose("sku"); state = read(); assert.equal(state.hasDesignChanges, true);
});

const media = [{ id: "front", viewId: "front", type: "image", name: "Front", url: "/front.webp" }];
function gallery(state) {
  function MockRenderer({ enabled, preloadSources }) { return React.createElement("span", {
    "data-testid": "renderer-mounted", "data-render-enabled": String(enabled), "data-preload-count": preloadSources?.length,
  }); }
  const mocks = new Map([
    ["next/dynamic", () => MockRenderer],
    [resolve("components/EasyCustomProductState"), { useEasyCustomProduct: () => state }],
    [resolve("lib/semi-renderer-view"), { semiRendererView: view => view }],
  ]);
  const { EasyCustomProductGallery } = load("components/EasyCustomProductGallery.tsx", mocks);
  return renderToStaticMarkup(React.createElement(EasyCustomProductGallery, { media, images: [], title: "Product" }));
}
test("initial gallery only mounts a paused resource warmer after API resolves, without rendering or loading UI", () => {
  for (const loading of [true, false]) {
    const html = gallery({ loading, hasDesignChanges: false, variantId: "sku", revision: 0, context: loading ? null : approved() });
    assert.ok(html.includes("View larger")); assert.equal(html.includes("renderer-mounted"), !loading); assert.ok(!html.includes("easy-custom-preview__loading"));
    if (!loading) assert.ok(html.includes('data-render-enabled="false"'));
  }
});
test("the first edit switches to semi preview and waiting-for-current-image loading", () => {
  const html = gallery({ loading: false, hasDesignChanges: true, variantId: "sku", revision: 1, context: approved() });
  assert.ok(!html.includes("View larger")); assert.ok(html.includes("easy-custom-preview__loading"));
});
test("unmodified add-to-bag copies the approved image, while modified designs upload their existing blob", async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  for (const mode of ["fetched", "loaded", "generated"]) {
    const generated = mode === "generated";
    const runtime = hooks(), calls = [], blob = new Blob(["preview"], { type: generated ? "image/png" : "image/webp" });
    let complete, cartAdds=0;
    const added = new Promise(resolve => { complete = resolve; });
    const id = "ec_11111111-1111-4111-8111-111111111111", previewUrl = `/api/store/easy-customizations/${id}/preview`;
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (url === "/front.webp") return { ok: true, blob: async () => blob };
      if (url === "/api/store/easy-customizations") return { ok: true, json: async () => ({ id, revision: 1, previewUrl, previewReady: false }) };
      if (url === previewUrl) return { ok: true, json: async () => ({ ready: true }) };
      throw new Error(`Unexpected request: ${url}`);
    };
    const mocks = new Map([
      ["react", runtime.react],
      ["next/link", function MockLink() { return null; }],
      [resolve("lib/design-payload"), { designRequestBody: async payload => ({ headers: {}, body: JSON.stringify(payload) }) }],
      [resolve("lib/easy-order-preview"), { easyOrderPreview: async value => value, easyOrderPreviewFromLoadedImage: async () => mode === "loaded" ? blob : null }],
      [resolve("lib/store"), { addToCart: async line => { assert.equal(line.designSessionId, id); cartAdds++; complete(); } }],
    ]);
    const { EasyAddToCart } = load("components/EasyAddToCart.tsx", mocks);
    const state = { context: approved(), variantId: "sku", modelVariantId: "small", revision: generated ? 1 : 0,
      preview: { viewId: "front", ...(generated ? { blob } : { url: "/front.webp" }) }, designData: approved().designReference.design_data, cartPending: false, setCartPending() {} };
    const tree = EasyAddToCart({ state });
    const button = tree.props.children[0]; assert.equal(button.props.disabled, false); button.props.onClick();
    await added;
    assert.equal(calls.some(call => call.url === "/front.webp"), mode === "fetched");
    assert.equal(calls.find(call => call.url === previewUrl).options.body, blob);
    assert.equal(calls.find(call => call.url === previewUrl).options.headers["Content-Type"], blob.type);
    await new Promise(resolve=>setImmediate(resolve));
    button.props.onClick();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(cartAdds,2);
    assert.equal(calls.filter(call=>call.url==="/api/store/easy-customizations").length,1);
    assert.equal(calls.filter(call=>call.url===previewUrl).length,1);
  }
});
