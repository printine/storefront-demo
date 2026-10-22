import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

const version = "placement-colors-v2";
const flush = () => new Promise(resolve => setImmediate(resolve));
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
  const hooks = { ...React,
    useState(initial) {
      const instance = current, index = instance.cursor++;
      instance.cells[index] ??= { value: typeof initial === "function" ? initial() : initial };
      return [instance.cells[index].value, next => { instance.cells[index].value = typeof next === "function" ? next(instance.cells[index].value) : next; }];
    },
    useRef(initial) { return current.cells[current.cursor++] ??= { current: initial }; },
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
  t.after(() => {
    instances.forEach(instance => instance.cells.forEach(cell => cell?.cleanup?.()));
    globalThis.fetch = previous.fetch; globalThis.window = previous.window;
  });
  return { gallery, mount, requests, timers };
}
const summary = () => ({ draftId: "draft", revision: 3, rendererVersion: version, previewUrl: "/approved-primary.png", needsRender: true,
  views: [{ viewId: "front", renderId: 1, name: "Front", previewUrl: "/approved-primary.png" },
    { viewId: "back", renderId: 2, name: "Back", previewUrl: null }, { viewId: "side", renderId: 3, name: "Side", previewUrl: null }] });
const props = { productId: "product", variantId: "variant", images: [], title: "Bag", basePlate: { renders: [1, 2, 3].map(id => ({
  id, render_areas: [{ name: "bg", width: 100, height: 100 }],
})) } };
const button = (tree, label) => find(tree, node => node.type === "button" && text(node) === label);
const child = tree => find(tree, node => typeof node.type === "function" && "requestKey" in node.props);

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
  button(tree, "Load another view").props.onClick(); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  let element = child(tree);
  assert.ok(element.key.includes(version));
  const renderer = f.mount(element.type);
  const old = find(renderer.render(element.props), node => node.type === "Renderer").props;
  assert.equal(old.colorMode, "placement");
  old.onRendered({ renderId: 2, blob: new Blob(["correct back"], { type: "image/png" }) }); await flush();
  const firstUpload = f.requests.find(request => request.method === "POST");
  assert.equal(new URL(firstUpload.url, "https://shop.test").searchParams.get("rendererVersion"), version);
  assert.equal(new URL(firstUpload.url, "https://shop.test").searchParams.get("viewId"), "back");
  tree = f.gallery.render(props); element = child(tree); renderer.render(element.props);
  button(tree, "Load another view").props.onClick(); tree = f.gallery.render(props); element = child(tree);
  const next = find(renderer.render(element.props), node => node.type === "Renderer").props;
  assert.equal(next.render.id, 3);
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
  button(tree, "Load another view").props.onClick(); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
  assert.match(text(tree), /design changed/);
  assert.equal(child(tree), undefined);
  assert.equal(f.requests.filter(request => request.method === "POST").length, 0);
  assert.deepEqual(find(tree, node => node.type === "Gallery").props.images, ["/approved-primary.png"]);
});

test("renderer callbacks are isolated by version, revision and active lifecycle even with the same render ID", async t => {
  const f = fixture(t, async url => Response.json({ ...summary(), ...(url.includes("response=summary") ? {} : { designData: { strap: { objects: [] } } }) }));
  f.gallery.render(props); await flush(); let tree = f.gallery.render(props);
  button(tree, "Load another view").props.onClick(); f.gallery.render(props); await flush(); tree = f.gallery.render(props);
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
