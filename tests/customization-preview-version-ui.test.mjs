import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

const version = "default-print-material-v4";
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function find(node, predicate) {
  if (!node || typeof node !== "object") return undefined;
  if (predicate(node)) return node;
  return React.Children.toArray(node.props?.children).map(child => find(child, predicate)).find(Boolean);
}
function text(node) {
  if (node == null || typeof node === "boolean") return "";
  return typeof node === "object" ? React.Children.toArray(node.props?.children).map(text).join("") : String(node);
}
function fixture(t, api) {
  let current;
  const instances = [], requests = [], timers = new Map(); let timerId = 0;
  const previous = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.fetch = async (url, options = {}) => { requests.push({ url, ...options }); return api(url, options); };
  globalThis.window = { setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id) };
  const equal = (left, right) => left && right && left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
  const effect = (callback, deps, layout) => {
    const instance = current, index = instance.cursor++, previous = instance.cells[index];
    if (!previous || !equal(previous.deps, deps)) {
      instance.cells[index] = { deps };
      (layout ? instance.layout : instance.effects).push(() => {
        previous?.cleanup?.(); instance.cells[index].cleanup = callback();
      });
    }
  };
  const memo = (factory, deps) => {
    const index = current.cursor++;
    if (!current.cells[index] || !equal(current.cells[index].deps, deps)) current.cells[index] = { deps, value: factory() };
    return current.cells[index].value;
  };
  const hooks = { ...React,
    useState(initial) {
      const instance = current, index = instance.cursor++;
      instance.cells[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [instance.cells[index].value, next => { instance.cells[index].value = typeof next === "function" ? next(instance.cells[index].value) : next; }];
    },
    useRef(initial) { return current.cells[current.cursor++] ??= { current: initial }; },
    useMemo: memo,
    useCallback: (callback, deps) => memo(() => callback, deps),
    useEffect: (callback, deps) => effect(callback, deps, false),
    useLayoutEffect: (callback, deps) => effect(callback, deps, true),
  };
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file), require = createRequire(file); cache.set(file, mod);
    mod.require = id => {
      if (id === "react") return hooks;
      if (id === "next/dynamic") return () => "Renderer";
      if (id === "./StoreProductGallery") return { StoreProductGallery: "Gallery" };
      if (id === "./SavedDesignViewPicker") return { SavedDesignViewPicker: "Picker" };
      if (id === "./ProductArtwork") return { ProductPlaceholder: "Placeholder" };
      if (id === "@/lib/semi-renderer-view") return { semiRendererView: view => view };
      if (id.startsWith("@/")) return load(resolve(id.slice(2) + ".ts"));
      return require(id);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText, file);
    return mod.exports;
  }
  function mount(component) {
    const instance = { cells: [], cursor: 0, layout: [], effects: [] }; instances.push(instance);
    return {
      render(props) {
        current = instance; instance.cursor = 0;
        const tree = component(props);
        instance.layout.splice(0).forEach(work => work()); instance.effects.splice(0).forEach(work => work());
        return tree;
      },
      cleanup() { instance.cells.forEach(cell => cell?.cleanup?.()); },
    };
  }
  const gallery = mount(load(resolve("components/SavedCustomDesignGallery.tsx")).SavedCustomDesignGallery);
  let rendererInstance, rendererElement;
  function renderer(tree) {
    const element = child(tree);
    if (!element || !rendererElement || element.type !== rendererElement.type || element.key !== rendererElement.key) {
      rendererInstance?.cleanup(); rendererInstance = element ? mount(element.type) : undefined;
    }
    rendererElement = element;
    return element ? find(rendererInstance.render(element.props), node => node.type === "Renderer").props : undefined;
  }
  t.after(() => {
    instances.forEach(instance => instance.cells.forEach(cell => cell?.cleanup?.()));
    globalThis.fetch = previous.fetch; globalThis.window = previous.window;
  });
  return { gallery, mount, requests, timers, renderer,
    mountStage: () => mount(load(resolve("components/StoreProductGallery.tsx")).StoreProductGallery),
  };
}
const summary = () => ({ draftId: "draft", revision: 3, rendererVersion: version, previewUrl: "/approved-primary.png", needsRender: true,
  views: [{ viewId: "front", renderId: 1, name: "Front", previewUrl: "/approved-primary.png" },
    { viewId: "back", renderId: 2, name: "Back", previewUrl: null }, { viewId: "side", renderId: 3, name: "Side", previewUrl: null }] });
const props = { productId: "product", variantId: "variant", images: [], title: "Bag", basePlate: { renders: [1, 2, 3].map(id => ({
  id, render_areas: [{ name: "bg", width: 100, height: 100 }],
})) } };
const child = tree => find(tree, node => typeof node.type === "function" && "requestKey" in node.props);
const gallery = tree => find(tree, node => node.type === "Gallery").props;
const picker = tree => (find(tree, node => node.type === "Picker") ?? gallery(tree).thumbnailPicker).props;
const uploads = f => f.requests.filter(request => request.method === "POST");
const uploadView = request => new URL(request.url, "https://shop.test").searchParams.get("viewId");
const designReads = f => f.requests.filter(request => request.url.includes("/customization-preview?") && !request.url.includes("response=summary"));
const contextReads = f => f.requests.filter(request => request.url.includes("/customization-context?"));
const design = () => ({ ...summary(), designData: { strap: { color: "#C92C2C", objects: [] } } });
const image = value => new Blob([value], { type: "image/png" });
const savedImage = viewId => Response.json({ previewUrl: `/new-${viewId}.png`, rendererVersion: version });

test("initial saved-design entry exposes every angle slot but requests only the small summary", async t => {
  const f = fixture(t, async url => {
    assert.ok(url.includes("response=summary"), "initial entry must not request designs, context, or extra angles");
    return Response.json(summary());
  });
  const entry = { ...props, basePlate: null };
  f.gallery.render(entry); await flush(); const tree = f.gallery.render(entry);
  assert.equal(f.requests.length, 1);
  assert.equal(f.renderer(tree), undefined);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.deepEqual(gallery(tree).media.map(item => item.id), ["front"]);
  assert.deepEqual(picker(tree).views.map(view => [view.viewId, view.previewUrl]), [
    ["front", "/approved-primary.png"], ["back", null], ["side", null],
  ]);
  assert.equal(picker(tree).pendingViewId, null);
});

test("successive next actions advance the requested angle while the previous main image remains displayed", async t => {
  const read = deferred();
  const localizedSummary = { ...summary(), views: summary().views.map(view => ({ ...view, name: `效果图 ${view.renderId}` })) };
  const f = fixture(t, async (url, options) => options.method === "POST" ? savedImage(uploadView({ url }))
    : url.includes("response=summary") ? Response.json(localizedSummary) : read.promise);
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  assert.equal(gallery(tree).navigation.current, 1); assert.equal(gallery(tree).navigation.total, 3);
  const step = gallery(tree).navigation.onStep;
  step(1); tree = f.gallery.render(props);
  assert.equal(picker(tree).pendingViewId, "back");
  assert.equal(text(gallery(tree).stageOverlay), "Preparing preview…", "source-language view names must not leak into the loading indicator");
  assert.equal(gallery(tree).selectedMediaId, "front");
  // Reuse the original handler: the latest desired view must win even before a new closure is observed.
  step(1); tree = f.gallery.render(props);
  assert.equal(picker(tree).pendingViewId, "side");
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.equal(gallery(tree).navigation.current, 1, "the counter describes the still-visible image during preparation");
  assert.equal(designReads(f).length, 1);
  read.resolve(Response.json(design())); await flush(); tree = f.gallery.render(props);
  const renderer = f.renderer(tree); assert.equal(renderer.render.id, 3);
  renderer.onRendered({ renderId: 3, blob: image("side") }); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.equal(gallery(tree).navigation.current, 3); assert.equal(gallery(tree).navigation.total, 3);
  assert.deepEqual(uploads(f).map(uploadView), ["side"]);
});

test("the real gallery delegates arrows, keys and swipes across all angles even with one cached image", t => {
  const steps = [], cachedSelections = [];
  const f = fixture(t, async () => { throw new Error("Gallery navigation must not fetch an image by itself"); });
  const stage = f.mountStage();
  const stageProps = { images: ["/front.png"], title: "Bag", media: [{ id: "front", type: "image", url: "/front.png", name: "Front" }],
    selectedMediaId: "front", onSelectedMediaChange: id => cachedSelections.push(id),
    navigation: { current: 1, total: 3, onStep: direction => steps.push(direction) } };
  let tree = stage.render(stageProps);
  const previous = find(tree, node => node.props?.["aria-label"] === "Previous product media");
  const next = find(tree, node => node.props?.["aria-label"] === "Next product media");
  assert.ok(previous); assert.ok(next);
  assert.equal(text(find(tree, node => node.props?.["aria-label"] === "Media 1 of 3")), "1 / 3");
  previous.props.onClick(); next.props.onClick();
  let prevented = 0;
  for (const key of ["ArrowRight", "ArrowLeft"]) tree.props.onKeyDown({ key, target: { tagName: "DIV" }, preventDefault() { prevented++; } });
  assert.equal(prevented, 2);
  const main = find(tree, node => node.type === "button" && node.props.className === "product-gallery__enlarge");
  main.props.onPointerDown({ pointerType: "touch", isPrimary: true, pointerId: 1, clientX: 100, clientY: 20 });
  main.props.onPointerUp({ pointerId: 1, clientX: 20, clientY: 25 });
  main.props.onPointerDown({ pointerType: "touch", isPrimary: true, pointerId: 2, clientX: 20, clientY: 20 });
  main.props.onPointerUp({ pointerId: 2, clientX: 100, clientY: 25 });
  assert.deepEqual(steps, [-1, 1, 1, -1, 1, -1]);
  assert.deepEqual(cachedSelections, [], "all navigation must request a logical angle instead of cycling cached media");
  tree = stage.render({ ...stageProps, selectedMediaId: "side", media: [...stageProps.media, { id: "side", type: "image", url: "/side.png", name: "Side" }],
    navigation: { ...stageProps.navigation, current: 3 } });
  assert.equal(find(tree, node => node.type === "img").props.src, "/side.png");
  assert.equal(text(find(tree, node => node.props?.["aria-label"] === "Media 3 of 3")), "3 / 3", "a nonconsecutive cached angle retains its logical position");
});

test("a legacy preview without editable design disables missing angles and never starts preparation", async t => {
  const f = fixture(t, async url => {
    assert.ok(url.includes("response=summary"));
    return Response.json({ ...summary(), needsRender: false });
  });
  const entry = { ...props, basePlate: null };
  f.gallery.render(entry); await flush(); let tree = f.gallery.render(entry);
  assert.equal(picker(tree).canPrepare, false);
  assert.deepEqual(picker(tree).views.map(view => view.viewId), ["front", "back", "side"]);
  assert.equal(gallery(tree).selectedMediaId, "front");
  // Even a stale/inadvertent callback cannot turn an unavailable angle into a loading loop.
  picker(tree).onSelect("back"); tree = f.gallery.render(entry);
  assert.equal(picker(tree).pendingViewId, null);
  assert.equal(f.renderer(tree), undefined);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.equal(f.requests.length, 1);
});

test("an arbitrary missing angle renders first, and earlier-angle insertion or saved URL replacement never moves selection", async t => {
  const waits = new Map();
  const f = fixture(t, async (url, options) => {
    if (options.method === "POST") { const wait = deferred(); waits.set(uploadView({ url }), wait); return wait.promise; }
    return Response.json(url.includes("response=summary") ? summary() : design());
  });
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  const stage = f.mountStage();
  assert.equal(find(stage.render(gallery(tree)), node => node.type === "img").props.src, "/approved-primary.png");
  picker(tree).onSelect("side"); tree = f.gallery.render(props);
  assert.equal(gallery(tree).selectedMediaId, "front", "the current main image survives preparation");
  assert.equal(picker(tree).pendingViewId, "side");
  stage.render(gallery(tree)); tree = f.gallery.render(props);
  assert.equal(picker(tree).pendingViewId, "side", "controlled stage rerenders must not report the old displayed angle as a new user choice");
  await flush(); tree = f.gallery.render(props); const side = f.renderer(tree);
  assert.equal(side.render.id, 3, "the requested third angle must not generate the missing second angle first");
  side.onRendered({ renderId: 3, blob: image("side") }); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.deepEqual(gallery(tree).media.map(item => item.id), ["front", "side"]);
  assert.deepEqual(picker(tree).savingViews, ["side"]);
  assert.match(gallery(tree).media[1].url, /^blob:/);
  assert.equal(find(stage.render(gallery(tree)), node => node.type === "img").props.src, gallery(tree).media[1].url);
  waits.get("side").resolve(savedImage("side")); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.equal(gallery(tree).media[1].url, "/new-side.png");
  assert.equal(find(stage.render(gallery(tree)), node => node.type === "img").props.src, "/new-side.png");
  picker(tree).onSelect("back"); tree = f.gallery.render(props); const back = f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.equal(back.render.id, 2);
  stage.render(gallery(tree)); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(picker(tree).pendingViewId, "back");
  // A ready-angle selection takes effect synchronously even before React commits it.
  picker(tree).onSelect("side"); back.onRendered({ renderId: 2, blob: image("back") });
  tree = f.gallery.render(props); f.renderer(tree);
  assert.deepEqual(gallery(tree).media.map(item => item.id), ["front", "back", "side"]);
  assert.equal(gallery(tree).selectedMediaId, "side", "inserting a prior slot must not change the visible angle");
  assert.equal(find(stage.render(gallery(tree)), node => node.type === "img").props.src, "/new-side.png", "the real controlled gallery must retain the same main image after insertion");
  waits.get("back").resolve(savedImage("back")); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.deepEqual(gallery(tree).media.map(item => item.url), ["/approved-primary.png", "/new-back.png", "/new-side.png"]);
  assert.deepEqual(uploads(f).map(uploadView), ["side", "back"]);
  assert.equal(designReads(f).length, 1, "all subsequent angles reuse the already loaded design");
});

test("rapid missing-angle changes discard old renderer callbacks without uploading or selecting the wrong angle", async t => {
  const f = fixture(t, async (url, options) => options.method === "POST" ? savedImage(uploadView({ url }))
    : Response.json(url.includes("response=summary") ? summary() : design()));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  const old = f.renderer(tree);
  picker(tree).onSelect("side"); tree = f.gallery.render(props); const current = f.renderer(tree);
  assert.equal(current.render.id, 3);
  old.onRendered({ renderId: 2, blob: image("obsolete back") }); old.onError();
  tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(uploads(f).length, 0);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.deepEqual(picker(tree).failedViews, []);
  assert.equal(picker(tree).pendingViewId, "side");
  current.onRendered({ renderId: 3, blob: image("side") }); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  old.onRendered({ renderId: 2, blob: image("late back") }); old.onError();
  assert.deepEqual(uploads(f).map(uploadView), ["side"]);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.equal(designReads(f).length, 1);
});

test("choosing a ready angle cancels pending rendering and late completion cannot steal its main image", async t => {
  const f = fixture(t, async url => Response.json(url.includes("response=summary") ? summary() : design()));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  const old = f.renderer(tree);
  picker(tree).onSelect("front"); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(picker(tree).pendingViewId, null);
  old.onRendered({ renderId: 2, blob: image("cancelled back") }); old.onError();
  tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.deepEqual(picker(tree).failedViews, []);
  assert.equal(uploads(f).length, 0);
});

test("a failed render stays on its own slot while other angles work and retry reuses prepared resources", async t => {
  const f = fixture(t, async (url, options) => options.method === "POST" ? savedImage(uploadView({ url }))
    : Response.json(url.includes("response=summary") ? summary() : design()));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  f.renderer(tree).onError(); tree = f.gallery.render(props); f.renderer(tree);
  assert.deepEqual(picker(tree).failedViews, ["back"]);
  assert.equal(picker(tree).pendingViewId, null);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.match(text(tree), /Could not render this design angle/);
  picker(tree).onSelect("side"); tree = f.gallery.render(props);
  assert.deepEqual(picker(tree).failedViews, ["back"]);
  assert.equal(picker(tree).pendingViewId, "side");
  assert.doesNotMatch(text(tree), /Could not render this design angle/);
  f.renderer(tree).onRendered({ renderId: 3, blob: image("side") }); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  picker(tree).onSelect("back"); tree = f.gallery.render(props);
  assert.deepEqual(picker(tree).failedViews, []);
  assert.equal(gallery(tree).selectedMediaId, "side");
  f.renderer(tree).onRendered({ renderId: 2, blob: image("retried back") }); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "back");
  assert.equal(designReads(f).length, 1);
  assert.deepEqual(uploads(f).map(uploadView), ["side", "back"]);
});

for (const stage of ["design", "context"]) test(`a shared ${stage} preparation failure belongs to the latest requested slot and can be retried`, async t => {
  const wait = deferred(); let attempts = 0;
  const f = fixture(t, async (url, options) => {
    if (options.method === "POST") return savedImage(uploadView({ url }));
    if (url.includes("response=summary")) return Response.json(summary());
    const selectedStage = url.includes("/customization-context?") ? "context" : "design";
    if (selectedStage === stage && ++attempts === 1) return wait.promise;
    return Response.json(selectedStage === "context" ? { basePlate: props.basePlate } : design());
  });
  const entry = { ...props, basePlate: null };
  f.gallery.render(entry); await flush(); let tree = f.gallery.render(entry);
  picker(tree).onSelect("back"); f.gallery.render(entry); await flush(); tree = f.gallery.render(entry);
  picker(tree).onSelect("side"); tree = f.gallery.render(entry); f.renderer(tree);
  assert.equal(designReads(f).length, 1); assert.equal(contextReads(f).length, 1);
  wait.reject(new Error(`${stage} preparation offline`)); await flush(); tree = f.gallery.render(entry); f.renderer(tree);
  assert.deepEqual(picker(tree).failedViews, ["side"]);
  assert.equal(picker(tree).pendingViewId, null);
  assert.equal(gallery(tree).selectedMediaId, "front");
  assert.match(text(tree), stage === "design" ? /design preparation offline/ : /context preparation offline/);
  picker(tree).onSelect("side"); f.gallery.render(entry); await flush(); tree = f.gallery.render(entry);
  const renderer = f.renderer(tree); assert.equal(renderer.render.id, 3);
  renderer.onRendered({ renderId: 3, blob: image("recovered side") }); await flush(); tree = f.gallery.render(entry); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.deepEqual(picker(tree).failedViews, []);
  assert.equal(designReads(f).length, stage === "design" ? 2 : 1);
  assert.equal(contextReads(f).length, stage === "context" ? 2 : 1);
});

test("failed saving keeps the local preview and retries only its original upload with synchronous duplicate protection", async t => {
  const first = deferred(), retry = deferred();
  const f = fixture(t, async (url, options) => {
    if (options.method === "POST") return uploads(f).length === 1 ? first.promise : retry.promise;
    return Response.json(url.includes("response=summary") ? summary() : design());
  });
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("side"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  const blob = image("unsaved side"); f.renderer(tree).onRendered({ renderId: 3, blob });
  tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(gallery(tree).selectedMediaId, "side");
  const localUrl = gallery(tree).media.find(item => item.id === "side").url;
  assert.match(localUrl, /^blob:/);
  first.reject(new Error("image upload offline")); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.deepEqual(picker(tree).unsavedViews, ["side"]);
  assert.deepEqual(picker(tree).failedViews, []);
  assert.deepEqual(picker(tree).savingViews, []);
  assert.equal(picker(tree).pendingViewId, null);
  assert.equal(gallery(tree).media.find(item => item.id === "side").url, localUrl);
  assert.equal(find(tree, node => node.props?.role === "alert"), undefined, "a save failure must not replace the stage with a global error");
  picker(tree).onSelect("front"); tree = f.gallery.render(props); f.renderer(tree);
  const retrySave = picker(tree).onRetrySave;
  retrySave("side"); retrySave("side");
  assert.equal(uploads(f).length, 2, "two same-tick retries must send exactly one additional upload");
  assert.equal(uploads(f)[0].body, blob); assert.equal(uploads(f)[1].body, blob);
  assert.equal(uploads(f)[0].url, uploads(f)[1].url);
  assert.equal(designReads(f).length, 1);
  tree = f.gallery.render(props); f.renderer(tree);
  assert.equal(child(tree).props.requestKey, null, "saving must not schedule another render");
  assert.deepEqual(picker(tree).savingViews, ["side"]);
  assert.equal(gallery(tree).selectedMediaId, "front");
  retry.resolve(savedImage("side")); await flush(); tree = f.gallery.render(props); f.renderer(tree);
  assert.deepEqual(picker(tree).unsavedViews, []); assert.deepEqual(picker(tree).savingViews, []);
  assert.equal(gallery(tree).media.find(item => item.id === "side").url, "/new-side.png");
  assert.equal(gallery(tree).selectedMediaId, "front", "a late upload must not select its old angle");
});

test("a requested angle already prepared by another tab is selected directly from the refreshed saved previews", async t => {
  const f = fixture(t, async url => {
    if (url.includes("response=summary")) return Response.json(summary());
    return Response.json({ ...summary(), needsRender: false, views: summary().views.map(view => ({
      ...view, previewUrl: view.previewUrl || `/already-${view.viewId}.png`,
    })) });
  });
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("side"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  assert.equal(picker(tree).pendingViewId, null);
  assert.equal(gallery(tree).selectedMediaId, "side");
  assert.equal(gallery(tree).media.find(item => item.id === "side").url, "/already-side.png");
  assert.equal(f.renderer(tree), undefined);
  assert.equal(uploads(f).length, 0);
});

test("derived uploads use the current version and old angle completions cannot become the next angle", async t => {
  const f = fixture(t, async (url, options) => {
    if (options.method === "POST") {
      const query = new URL(url, "https://shop.test").searchParams;
      return Response.json({ previewUrl: `/new-${query.get("viewId")}.png`, rendererVersion: version });
    }
    return Response.json({ ...summary(), ...(url.includes("response=summary") ? {} : { designData: { strap: { color: "#C92C2C", objects: [] } } }) });
  });
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  assert.deepEqual(find(tree, node => node.type === "Gallery").props.images, ["/approved-primary.png"]);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  let element = child(tree);
  assert.ok(element.key.includes(version));
  const renderer = f.mount(element.type);
  const old = find(renderer.render(element.props), node => node.type === "Renderer").props;
  assert.equal(old.colorMode, "placement");
  assert.equal(old.enabled, true, "the requested missing angle must compose");
  old.onRendered({ renderId: 2, blob: new Blob(["correct back"], { type: "image/png" }) }); await flush();
  const firstUpload = f.requests.find(request => request.method === "POST");
  assert.equal(new URL(firstUpload.url, "https://shop.test").searchParams.get("rendererVersion"), version);
  assert.equal(new URL(firstUpload.url, "https://shop.test").searchParams.get("viewId"), "back");
  tree = f.gallery.render(props); element = child(tree);
  assert.equal(element.props.requestKey, null);
  const idle = find(renderer.render(element.props), node => node.type === "Renderer").props;
  assert.equal(idle.enabled, false, "the retained SDK session must stop composing once the angle is ready");
  picker(tree).onSelect("side"); tree = f.gallery.render(props); element = child(tree);
  const next = find(renderer.render(element.props), node => node.type === "Renderer").props;
  assert.equal(next.render.id, 3);
  assert.equal(next.enabled, true, "choosing another missing angle must resume composition");
  const count = f.requests.length;
  old.onRendered({ renderId: 2, blob: new Blob(["late back"]) }); old.onError();
  assert.equal(f.requests.length, count);
  next.onRendered({ renderId: 3, blob: new Blob(["correct side"], { type: "image/png" }) });
  // The old renderer callback must stay stale even after another angle has completed.
  old.onRendered({ renderId: 2, blob: new Blob(["late back after side"], { type: "image/png" }) }); old.onError();
  await flush();
  const uploads = f.requests.filter(request => request.method === "POST");
  assert.deepEqual(uploads.map(request => new URL(request.url, "https://shop.test").searchParams.get("viewId")), ["back", "side"]);
  tree = f.gallery.render(props);
  assert.deepEqual(find(tree, node => node.type === "Gallery").props.images, ["/approved-primary.png", "/new-back.png", "/new-side.png"]);
});

test("a changed server renderer version cannot supply editable data to the old client", async t => {
  const f = fixture(t, async url => Response.json({ ...summary(), ...(url.includes("response=summary") ? {} : {
    rendererVersion: "future-renderer", designData: { strap: { objects: [] } },
  }) }));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  assert.match(text(tree), /design changed/);
  assert.equal(child(tree), undefined);
  assert.equal(f.requests.filter(request => request.method === "POST").length, 0);
  assert.deepEqual(find(tree, node => node.type === "Gallery").props.images, ["/approved-primary.png"]);
});

test("renderer callbacks are isolated by version, revision and active lifecycle even with the same render ID", async t => {
  const f = fixture(t, async url => Response.json({ ...summary(), ...(url.includes("response=summary") ? {} : { designData: { strap: { objects: [] } } }) }));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  picker(tree).onSelect("back"); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  const element = child(tree), renderer = f.mount(element.type), completed = [], errors = [];
  const renderProps = { ...element.props, onRendered: async blob => { completed.push(blob); }, onError: error => { errors.push(error); } };
  const first = find(renderer.render(renderProps), node => node.type === "Renderer").props;
  const newerProps = { ...renderProps, requestKey: JSON.stringify(["draft", 4, "future-renderer", "back", 2, 0]) };
  const newer = find(renderer.render(newerProps), node => node.type === "Renderer").props;
  first.onRendered({ renderId: 2, blob: new Blob(["old version"]) }); first.onError();
  assert.equal(completed.length, 0); assert.equal(errors.length, 0);
  newer.onRendered({ renderId: 2, blob: new Blob(["current version"]) });
  assert.equal(completed.length, 1);
  const lastProps = { ...newerProps, requestKey: "another-request" };
  const last = find(renderer.render(lastProps), node => node.type === "Renderer").props;
  renderer.cleanup(); last.onRendered({ renderId: 2, blob: new Blob(["unmounted"]) }); last.onError();
  assert.equal(completed.length, 1); assert.equal(errors.length, 0);
});

test("only Full Custom gallery and fallback rendering opt into placement colors; Easy keeps the SDK default", () => {
  function attributes(file, tag) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls = [];
    function visit(node) {
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === tag)
        calls.push(node.attributes.properties);
      ts.forEachChild(node, visit);
    }
    visit(source); assert.equal(calls.length, 1, `${file} must retain one renderer call`);
    return calls[0];
  }
  for (const file of ["components/SavedCustomDesignGallery.tsx", "components/FullCustomDesigner.tsx"]) {
    const mode = attributes(file, "PrintineSemiRenderer").find(attribute => ts.isJsxAttribute(attribute) && attribute.name.text === "colorMode");
    assert.ok(mode?.initializer && ts.isStringLiteral(mode.initializer), `${file} must select an explicit color mode`);
    assert.equal(mode.initializer.text, "placement");
  }
  assert.equal(attributes("components/EasyCustomProductGallery.tsx", "Renderer")
    .some(attribute => ts.isJsxAttribute(attribute) && attribute.name.text === "colorMode"), false);
});
