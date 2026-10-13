import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

test("gallery preloads without rendering, renders only selected stale views, and rejects outdated completions", () => {
  const cells = [], pending = [], timers = new Map(); let cursor = 0, timerId = 0;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const hooks = {
    ...React,
    useState(initial) {
      const i = cursor++;
      cells[i] ??= { value: typeof initial === "function" ? initial() : initial };
      return [cells[i].value, value => { cells[i].value = typeof value === "function" ? value(cells[i].value) : value; }];
    },
    useRef: initial => cells[cursor++] ??= { current: initial },
    useMemo(fn, deps) {
      const i = cursor++;
      if (!same(cells[i]?.deps, deps)) cells[i] = { value: fn(), deps };
      return cells[i].value;
    },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!same(cells[i]?.deps, deps)) { pending.push({ i, fn, previous: cells[i] }); cells[i] = { deps }; }
    },
  };
  const front = { id: 1, image: "/front.png", render_areas: [{ name: "bg", image: "/front-bg.png" }, { image: "/cover.png" }] };
  const back = { id: 2, image: "/back.png", render_areas: [{ name: "bg", image: "/back-bg.png" }, { image: "/cover.png" }] };
  const captures = [];
  const state = { variantId: "sku", modelVariantId: "white", revision: 0, designData: {}, hasDesignChanges: false,
    context: { basePlate: { renders: [front, back], areas: [] }, previewViews: [{ viewId: "front", renderId: 1 }, { viewId: "back", renderId: 2 }] },
    capturePreview: (...args) => captures.push(args), rendererRef: { current: null },
  };
  const mocks = new Map([
    ["react", hooks], ["next/dynamic", () => "Renderer"],
    ["./EasyCustomProductState", { useEasyCustomProduct: () => state }],
    ["./StoreProductGallery", { StoreProductGallery: "Gallery" }],
    ["./EasyPreviewLoading", { EasyPreviewLoading: "Loading" }],
    ["@/lib/easy-preview", { printableEasyData: data => data }],
    ["@/lib/semi-renderer-view", { semiRendererView: view => view }],
  ]);
  function load(file) {
    const mod = new Module(file), require = createRequire(file);
    mod.require = id => mocks.has(id) ? mocks.get(id) : id === "@/lib/easy-preview-cache" ? load(resolve("lib/easy-preview-cache.ts")) : require(id);
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText, file);
    return mod.exports;
  }
  const component = load(resolve("components/EasyCustomProductGallery.tsx")).EasyCustomProductGallery;
  const previousWindow = globalThis.window;
  globalThis.window = { setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; }, clearTimeout: id => timers.delete(id) };
  const props = { images: [], title: "Product", media: [
    { id: "front", viewId: "front", type: "image", url: "/approved-front.png" },
    { id: "back", viewId: "back", type: "image", url: "/approved-back.png" },
  ] };
  function find(node, type) {
    if (!node || typeof node !== "object") return;
    if (node.type === type) return node.props;
    const children = node.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) { const match = find(child, type); if (match) return match; }
  }
  function commit() {
    cursor = 0; pending.length = 0;
    const tree = component(props);
    pending.forEach(item => item.previous?.cleanup?.());
    pending.forEach(item => { cells[item.i].cleanup = item.fn(); });
    return { renderer: find(tree, "Renderer"), gallery: find(tree, "Gallery") };
  }
  function settleSnapshot() {
    for (const [id, timer] of timers) if (timer.delay === 250) { timers.delete(id); timer.fn(); }
    return commit();
  }
  try {
    let output = commit();
    assert.equal(output.renderer.enabled, false);
    assert.deepEqual(output.renderer.preloadSources, ["/front-bg.png", "/cover.png", "/back-bg.png"]);
    assert.equal(output.renderer.render.id, 1, 'selected render must be known before the first edit, not an empty placeholder');
    assert.equal(output.renderer.preloadDesignData, state.designData);
    assert.equal(output.gallery.stageOverlay, undefined);
    state.hasDesignChanges = true; state.revision = 1; state.designData = { front: { objects: [{ text: "A" }] } };
    output = commit(); assert.equal(output.renderer.enabled, false, "debounce must pause retained renderer");
    output = settleSnapshot(); assert.equal(output.renderer.enabled, true); assert.equal(output.renderer.render.id, 1);
    const warmSources = output.renderer.preloadSources;
    output.renderer.onRendered({ renderId: 1, blob: new Blob(["front1"]) });
    output = commit(); assert.equal(output.renderer.enabled, false);
    const frontUrl = output.gallery.media[0].url;
    output.gallery.onSelectedMediaChange("back"); output = commit();
    assert.equal(output.renderer.enabled, true); assert.equal(output.renderer.render.id, 2);
    assert.equal(output.renderer.preloadSources, warmSources, "selection must not restart all-view warm-up");
    output.renderer.onAssetReady('/back-bg.png', 'blob:cached-background');
    output = commit();
    assert.equal(output.gallery.stageOverlay.props.image, 'blob:cached-background', 'loading overlay must not remount raw remote bg');
    output.renderer.onRendered({ renderId: 2, blob: new Blob(["back1"]) }); output = commit();
    const backUrl = output.gallery.media[1].url;
    output.gallery.onSelectedMediaChange("front"); output = commit();
    assert.equal(output.renderer.enabled, false, "latest cached front must not compose again");
    assert.equal(output.gallery.media[0].url, frontUrl);
    assert.equal(captures.at(-1)[2], "front", "cart preview must follow selected cached view");

    state.revision = 2; state.designData = { front: { objects: [{ text: "B" }] } };
    output = commit(); assert.equal(output.renderer.enabled, false);
    output = settleSnapshot(); assert.equal(output.renderer.render.id, 1); assert.equal(output.renderer.enabled, true);
    const outdated = output.renderer;
    state.revision = 3; state.designData = { front: { objects: [{ text: "C" }] } };
    output = commit(); assert.equal(output.renderer.enabled, false);
    const captureCount = captures.length;
    outdated.onRendered({ renderId: 1, blob: new Blob(["outdated"]) });
    assert.equal(captures.length, captureCount, "old completion must not capture a new-version cart preview");
    output = settleSnapshot(); output.renderer.onRendered({ renderId: 1, blob: new Blob(["front3"]) });
    output = commit(); assert.equal(output.renderer.enabled, false);
    assert.notEqual(output.gallery.media[0].url, frontUrl);
    assert.equal(output.gallery.media[1].url, backUrl, "unselected stale thumbnail must survive front update");
    output.gallery.onSelectedMediaChange("back"); output = commit();
    assert.equal(output.renderer.enabled, true); assert.equal(output.renderer.render.id, 2, "generate stale back only when selected");
    const selectedCaptureCount = captures.length;
    outdated.onRendered({ renderId: 1, blob: new Blob(["outdated again"]) });
    outdated.onError();
    output = commit();
    assert.equal(captures.length, selectedCaptureCount); assert.equal(output.renderer.enabled, true);

    state.moving = { id: 'photo', placementId: 'front' };
    output = commit();
    assert.equal(output.renderer.enabled, false, 'opening Move pauses composition');
    assert.equal(output.gallery.stageOverlay, undefined);
    state.revision = 4; state.designData = { front: { objects: [{ text: 'moved once' }] } };
    output = commit(); output = settleSnapshot();
    assert.equal(output.renderer.enabled, false, 'committing a drag inside Move must not render');
    assert.equal(output.gallery.stageOverlay, undefined, 'Move must not show preview loading after each drag');
    state.revision = 5; state.designData = { front: { objects: [{ text: 'final position' }] } };
    output = commit(); output = settleSnapshot();
    assert.equal(output.renderer.enabled, false);
    state.moving = null;
    output = commit(); output = settleSnapshot();
    assert.equal(output.renderer.enabled, true, 'Done composes the final Move snapshot');
    assert.equal(output.renderer.designData, state.designData);
  } finally {
    cells.forEach(cell => cell?.cleanup?.());
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
});
