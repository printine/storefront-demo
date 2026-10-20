import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import * as React from "react";
import { renderToReadableStream } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { createFromReadableStream } = require("next/dist/compiled/react-server-dom-turbopack/cjs/react-server-dom-turbopack-client.browser.production.js");

const compile = file => ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const flush = () => new Promise(done => setImmediate(done));
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function loader(mocks = new Map()) {
  const modules = new Map();
  return function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const mod = new Module(file), require = createRequire(file); modules.set(file, mod);
    mod.require = id => {
      if (mocks.has(id)) return mocks.get(id);
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2)) : resolve(dirname(file), id);
      if (mocks.has(path)) return mocks.get(path);
      return load(`${path}${path.includes("components/") ? ".tsx" : ".ts"}`);
    };
    mod._compile(compile(file), file);
    return mod.exports;
  };
}
const approved = (variantId = "sku-a", modelVariantId = "model-a") => ({
  workId: "work", revision: 3, modelId: "model", modelVersion: 7, modelVariantId,
  store: { productId: "product", variantId }, basePlate: { areas: [], renders: [] }, previewViews: [],
  designReference: { design_data: { front: { objects: [{ id: "text", type: "i-text", text: "Hello", customConfig: {} }], image: "/art.png" } } },
});

function provider(initialContext) {
  const cells = []; let cursor = 0, pendingEffects = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = typeof initial === "function" ? initial() : initial;
      return [cells[i], value => { cells[i] = typeof value === "function" ? value(cells[i]) : value; }]; },
    useRef(initial) { return cells[cursor++] ??= { current: initial }; },
    useMemo: fn => fn(), useCallback: fn => fn,
    useEffect(fn, deps) { const i = cursor++; if (!same(cells[i]?.deps, deps)) {
      pendingEffects.push({ i, fn, previous: cells[i] }); cells[i] = { deps, fn };
    } },
  };
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, options });
    const query = new URL(url, "https://shop.test").searchParams;
    return Response.json(approved(query.get("variantId"), query.get("modelVariantId")));
  };
  const file = resolve("components/EasyCustomProductState.tsx"), exports = {}, require = createRequire(file);
  const load = loader();
  new Function("exports", "require", "fetch", "AbortController", "window", compile(file))(
    exports, id => id === "react" ? hooks : id.startsWith("@/") ? load(resolve(`${id.slice(2)}.ts`)) : require(id),
    fetch, AbortController, { location: { origin: "https://shop.test" } },
  );
  const props = { productId: "product", workId: "work", workRevision: 3, modelId: "model", modelVersion: 7,
    initialVariantId: "sku-a", initialModelVariantId: "model-a", modelVariantIds: ["model-a", "model-b"],
    variantModelIds: { "sku-a": "model-a", "sku-b": "model-b" }, available: true, initialContext };
  return { requests, props,
    read() {
      cursor = 0; pendingEffects = [];
      const value = exports.EasyCustomProductState(props).props.value;
      pendingEffects.forEach(({ previous }) => previous?.cleanup?.());
      pendingEffects.forEach(({ i, fn }) => { cells[i].cleanup = fn(); });
      return value;
    },
    replayEffects() { cells.filter(cell => cell?.fn).forEach(cell => { cell.cleanup?.(); cell.cleanup = cell.fn(); }); },
  };
}

async function flightBootstrap() {
  let controller;
  const stream = new ReadableStream({ start(value) { controller = value; } });
  const root = createFromReadableStream(stream, {});
  // These are real Flight records: the root props reference a streamed Promise.
  controller.enqueue(new TextEncoder().encode('0:{"initialContext":"$@1"}\n'));
  const props = await root;
  return { context: props.initialContext, resolve(result) {
    controller.enqueue(new TextEncoder().encode(`1:${JSON.stringify(result)}\n`)); controller.close();
  } };
}

test("a real production Flight thenable loads streamed context and survives Strict Mode cancellation", async () => {
  const flight = await flightBootstrap();
  assert.equal(flight.context.then(() => {}, () => {}), undefined, "React Flight thenables do not return a chained Promise");
  const f = provider(flight.context);
  assert.doesNotThrow(() => f.read(), "the provider must first assimilate the Flight thenable into a native Promise");
  f.replayEffects(); flight.resolve({ data: approved() }); await flush();
  assert.equal(f.read().context.workId, "work"); assert.equal(f.requests.length, 0);
});

test("a real Flight error result keeps Retry available without a render crash or duplicate request", async () => {
  const flight = await flightBootstrap(), f = provider(flight.context);
  f.read(); flight.resolve({ error: "Template unavailable" }); await flush();
  assert.match(f.read().error, /Template unavailable/); assert.equal(f.requests.length, 0);
  f.read().retry(); f.read(); await flush();
  assert.equal(f.requests.length, 1); assert.ok(f.read().context); assert.equal(f.read().error, "");
});

test("initial server context loads once without a browser GET and keeps full identity validation", async () => {
  const gate = deferred(), f = provider(gate.promise);
  assert.equal(f.read().loading, true); assert.equal(f.requests.length, 0);
  gate.resolve({ data: approved() }); await flush();
  assert.equal(f.read().context.workId, "work"); assert.equal(f.requests.length, 0);
  const bad = provider(Promise.resolve({ data: { ...approved(), revision: 999 } }));
  bad.read(); await flush(); assert.match(bad.read().error, /design changed/i);
  assert.equal(bad.read().context, null); assert.equal(bad.requests.length, 0);
});

test("failed bootstrap shows its error and explicit Retry fetches a fresh context", async () => {
  const f = provider(Promise.resolve({ error: "Template unavailable" }));
  f.read(); await flush(); assert.match(f.read().error, /Template unavailable/);
  assert.equal(f.requests.length, 0);
  f.read().retry(); f.read(); await flush();
  assert.equal(f.requests.length, 1); assert.equal(f.read().error, ""); assert.ok(f.read().context);
});

test("switching a SKU away and back permanently abandons bootstrap", async () => {
  const f = provider(Promise.resolve({ data: approved() })); f.read(); await flush();
  f.read().choose("sku-b"); f.read(); await flush(); assert.equal(f.read().context.store.variantId, "sku-b");
  f.read().choose("sku-a"); f.read(); await flush();
  assert.equal(f.requests.length, 2); assert.equal(f.read().context.store.variantId, "sku-a");
});

test("switching a Model variant away and back also reads fresh data", async () => {
  const f = provider(Promise.resolve({ data: approved() })); f.read(); await flush();
  f.read().chooseModelVariant("model-b"); f.read(); await flush();
  f.read().chooseModelVariant("model-a"); f.read(); await flush();
  assert.equal(f.requests.length, 2); assert.equal(f.read().context.modelVariantId, "model-a");
});

test("Strict Mode effect cancellation reuses the same server Promise without a duplicate GET", async () => {
  const gate = deferred(), f = provider(gate.promise);
  f.read(); f.replayEffects(); gate.resolve({ data: approved() }); await flush();
  assert.equal(f.requests.length, 0); assert.ok(f.read().context);
});

test("a late bootstrap result cannot replace the subsequently selected SKU", async () => {
  const gate = deferred(), f = provider(gate.promise); f.read();
  f.read().choose("sku-b"); f.read(); await flush();
  gate.resolve({ data: approved() }); await flush();
  assert.equal(f.requests.length, 1); assert.equal(f.read().context.store.variantId, "sku-b");
});

function pageFixture() {
  const EasyState = ({ children }) => React.createElement(React.Fragment, null, children);
  const item = { id: "product", slug: "hat", status: "published", sourceKind: "design_product", customizationMode: "easy_customize",
    sourceId: "work", sourceVersion: 3, sourceModelId: "model", sourceAppId: "app", sourceEnvironment: "development",
    title: "Hat", description: "", imageIds: [], imageUrls: [], categoryIds: [], collectionIds: [], tags: [], options: [],
    variants: [{ id: "sku-a", status: "active", priceCents: 1000, sourceVariantId: "model-a" }] };
  const state = { item, candidate: item, requests: [], available: async () => state.item,
    context: async () => ({ ...approved(), store: { ...approved().store, sourceVariantId: state.item.variants[0].sourceVariantId } }),
    sourceRead: async () => state.source, modelVariants: [{ id: "model-from-metadata" }],
    source: { id: "work", revision: 3, mode: "easy_customize", customizationContext: { available: true } } };
  const empty = () => null;
  class PrintineApiError extends Error {}
  const mocks = new Map([
    ["next/link", "a"], ["next/headers", { cookies: async () => ({ get: () => null }) }],
    ["next/navigation", { notFound() { throw new Error("not found"); }, redirect() { throw new Error("redirect"); } }],
    [resolve("lib/server/printine"), { PrintineApiError, connectionStatus: () => ({ connected: true, appId: "app", environment: "development" }) }],
    [resolve("lib/server/product-source-reads"), { productSourceJson: () => state.sourceRead() }],
    [resolve("lib/server/products"), { publishedStorefrontProduct: () => state.candidate, availablePublishedProduct: (...args) => state.available(...args), getProduct: () => state.item }],
    [resolve("lib/server/easy-customization-context"), { async easyCustomizationContext(...args) {
      const selected = Promise.resolve(args[2]).then(id => ({ ok: true, id }), cause => ({ ok: false, cause }));
      state.requests.push(args);
      const data = await state.context(), selection = await selected;
      if (!selection.ok) throw selection.cause;
      return { ...data, modelVariantId: selection.id ?? null };
    } }],
    [resolve("lib/server/auth"), { ADMIN_COOKIE: "admin", adminFromSessionToken: () => ({}) }],
    [resolve("lib/server/catalog"), { listCategories: () => [], listCollections: () => [] }],
    [resolve("lib/server/product-description"), { sanitizeProductDescriptionHtml: html => html }],
    [resolve("lib/storefront-products"), { storefrontProduct: () => ({ imageUrl: null }) }],
    [resolve("lib/product-media"), { mergeProductMedia: () => [], sourceMediaForProduct: () => [], uploadedMedia: () => [] }],
    [resolve("lib/seo"), { NO_INDEX: {}, pageMetadata: () => ({}) }],
    [resolve("lib/easy-product-details"), { hasPackageMeasurements: () => false, productDetailPresentation: () => ({ sizeRows: [], attributes: [], specifications: [], modelVariants: state.modelVariants, modelPackageRows: [], frozenModel: { id: "model", version: 7 } }) }],
    ...["StoreProductGallery", "EasyCustomProductGallery", "ManualProductPurchase", "PrintineCustomizationPicker", "EasyCustomProductOptions"].map(name => [resolve(`components/${name}`), { [name]: empty }]),
    [resolve("components/FullCustomProductState"), { FullCustomProductGallery: empty, FullCustomProductState: empty }],
    [resolve("components/EasyCustomProductState"), { EasyCustomProductState: EasyState }],
    [resolve("components/EasyRendererPreparation"), { EasyRendererPreparation: "code-warmup" }],
    [resolve("components/ProductGridLoading"), { ProductDetailLoading: "detail-skeleton" }],
  ]);
  const page = loader(mocks)(resolve("app/(store)/products/printine/[id]/page.tsx")).default;
  const shell = (id = "hat", query = {}) => page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });
  const find = async node => {
    node = await node;
    if (node?.type === EasyState) return node.props;
    for (const child of [node?.props?.children].flat(Infinity)) { const match = child && await find(child); if (match) return match; }
  };
  return { state, shell, render: async (id = "hat", query = {}) => find(await shell(id, query)) };
}

test("the code-only warmup and detail skeleton stream before metadata without exposing product content", async () => {
  const f = pageFixture(), gate = deferred(); f.state.available = () => gate.promise;
  const tree = await f.shell();
  const [warmup, detail] = tree.props.children;
  assert.equal(warmup.type, "code-warmup"); assert.deepEqual(warmup.props, {});
  assert.equal(detail.type, React.Suspense); assert.equal(detail.props.fallback.type, "detail-skeleton");
  assert.ok(detail.props.children instanceof Promise, "content stays pending behind the live metadata gate");
  gate.resolve(f.state.item); await detail.props.children;
  const preview = await f.shell("hat", { preview: "1" }); assert.notEqual(preview.type, React.Fragment);
});

test("production React HTML streaming accepts pending detail children and sends preparation before the detail gate", async () => {
  const f = pageFixture(), gate = deferred(); f.state.available = () => gate.promise;
  const tree = React.createElement("html", null, React.createElement("head"), React.createElement("body", null, await f.shell()));
  const stream = await renderToReadableStream(tree, { bootstrapScripts: ["/framework.js"] });
  const reader = stream.getReader(), decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  assert.ok(first.includes("<code-warmup")); assert.ok(first.includes("<detail-skeleton"));
  assert.ok(!first.includes("<h1"), "unverified product details cannot enter the initial chunk");
  gate.resolve(f.state.item);
  let remainder = "";
  for (;;) { const { value, done } = await reader.read(); if (done) break; remainder += decoder.decode(value); }
  assert.match(remainder, /<h1[^>]*>Hat<\/h1>/);
});

test("server context starts before live publication finishes and is passed without another read", async () => {
  const f = pageFixture(), availability = deferred(), context = deferred();
  f.state.available = () => availability.promise; f.state.context = () => context.promise;
  const rendering = f.render(); await flush();
  assert.equal(f.state.requests.length, 1);
  assert.deepEqual(f.state.requests[0].slice(0, 2), ["product", "sku-a"]);
  assert.ok(f.state.requests[0][2] instanceof Promise);
  availability.resolve(f.state.item);
  const props = await rendering;
  assert.ok(props.initialContext instanceof Promise, "the page streams a pending context rather than awaiting it");
  context.resolve(approved()); assert.deepEqual(await props.initialContext, { data: approved() });
});

test("fresh unavailable detail, disabled context and changed product identity cannot expose bootstrap", async () => {
  const withdrawn = pageFixture(); withdrawn.state.available = async () => null;
  await assert.rejects(withdrawn.render(), /not found/);
  const disabled = pageFixture(); disabled.state.source.customizationContext.available = false;
  assert.equal((await disabled.render()).initialContext, undefined);
  const changed = pageFixture(); changed.state.candidate = { ...changed.state.item, sourceVersion: 2 };
  assert.equal((await changed.render()).initialContext, undefined);
});

test("preview and canonical redirects never start speculative context requests", async () => {
  const preview = pageFixture(); await preview.render("hat", { preview: "1" }); assert.equal(preview.state.requests.length, 0);
  const canonical = pageFixture(); await assert.rejects(canonical.render("product"), /redirect/); assert.equal(canonical.state.requests.length, 0);
});

test("unbound store SKUs prepare the template concurrently, then use the real frozen Model metadata selection", async () => {
  const f = pageFixture(), availability = deferred();
  f.state.item.variants[0].sourceVariantId = null;
  f.state.available = () => availability.promise;
  const rendering = f.render(); await flush();
  assert.equal(f.state.requests.length, 1, "template I/O starts before the frozen Model selection is known");
  availability.resolve(f.state.item);
  const props = await rendering, result = await props.initialContext;
  assert.equal(props.initialModelVariantId, "model-from-metadata");
  assert.equal(result.data.modelVariantId, props.initialModelVariantId);
  assert.equal(result.data.store.sourceVariantId, null, "preparation never invents a priced SKU binding");
  assert.equal(f.state.requests.length, 1);
});

test("early metadata failure or redirect ends the page while the already-started context request can settle safely", async () => {
  for (const kind of ["availability", "source", "redirect"]) {
    const f = pageFixture(), network = deferred();
    f.state.context = () => network.promise;
    if (kind === "availability") f.state.available = async () => null;
    if (kind === "source") f.state.sourceRead = async () => { throw new Error("source unavailable"); };
    if (kind === "redirect") f.state.item = { ...f.state.item, id: "hat", slug: "new-canonical-slug" };
    await assert.rejects(f.render(), kind === "redirect" ? /redirect/ : /not found/);
    assert.equal(f.state.requests.length, 1);
    await flush(); network.resolve(approved()); await flush();
  }
});

test("an immediate upstream rejection is serialized as a safe result while availability is pending", async () => {
  const f = pageFixture(), availability = deferred();
  f.state.available = () => availability.promise;
  f.state.context = async () => { throw new Error("private upstream detail"); };
  const rendering = f.render(); await flush(); availability.resolve(f.state.item);
  assert.deepEqual(await (await rendering).initialContext, { error: "Could not load the approved customization template." });
});
