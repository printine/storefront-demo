import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import * as React from "react";
import ts from "typescript";

const flush = () => new Promise(resolve => setImmediate(resolve));
function text(node) { if (node == null || typeof node === "boolean") return ""; if (typeof node !== "object") return String(node); return React.Children.toArray(node.props?.children).map(text).join(""); }
function find(node, predicate) {
  if (!node || typeof node !== "object") return [];
  return [...(predicate(node) ? [node] : []), ...React.Children.toArray(node.props?.children).flatMap(child => find(child, predicate))];
}
const product = (id, status = "draft") => ({ id, title: `Product ${id}`, slug: id, status, sourceKind: "manual", customizationMode: "standard", variants: [{ sku: `SKU-${id}`, priceCents: 1500 }], updatedAt: 1 });
function fixture(t, { products = [product("one"), product("two")], canWrite = true, modelUpdates = {}, mutate = async () => {} } = {}) {
  const cells = [], effects = [], requests = []; let cursor = 0;
  const hooks = { ...React,
    useState(initial) { const i = cursor++; if (!(i in cells)) cells[i] = typeof initial === "function" ? initial() : initial; return [cells[i], value => { cells[i] = typeof value === "function" ? value(cells[i]) : value; }]; },
    useRef(initial) { const i = cursor++; return cells[i] ??= { current: initial }; },
    useMemo(fn, deps) { const i = cursor++, previous = cells[i]; if (!previous || deps.some((value, j) => value !== previous.deps[j])) cells[i] = { deps, value: fn() }; return cells[i].value; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const i = cursor++, previous = cells[i]; if (!previous || deps.some((value, j) => value !== previous.deps[j])) effects.push(() => { previous?.cleanup?.(); cells[i] = { deps, cleanup: fn() }; }); },
  };
  const file = resolve("app/(admin)/admin/(protected)/products/page.tsx"), mod = new Module(file), require = createRequire(file);
  mod.require = id => {
    if (id === "react") return hooks;
    if (id === "next/link") return { __esModule: true, default: "a" };
    if (id === "@/components/admin/ui") return { Tag: "Tag" };
    if (id === "@/components/admin/ProductCover") return { ProductCover: "Cover" };
    if (id === "@/components/admin/AdminAccess") return { useAdminCanWrite: () => canWrite };
    if (id === "@/lib/admin/model-updates") return { MAX_MODEL_UPDATE_BATCH: 100 };
    if (id === "@/components/admin/ProductModelVersion") return { ModelUpdateBadge: "ModelUpdateBadge" };
    if (id === "@/components/admin/ModelUpgradeDialog") return { ModelUpgradeDialog: "ModelUpgradeDialog" };
    if (id === "@/lib/admin/product-bulk-status") return { MAX_BULK_PRODUCTS: 100 };
    if (id === "@/lib/admin/auth-client") return { adminRequest: async (path, options) => { if (path === "/products") return { products, modelUpdates }; const body = JSON.parse(options.body); requests.push(body); return mutate(body); } };
    return require(id);
  };
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, file);
  t.after(() => cells.forEach(cell => cell?.cleanup?.()));
  const render = () => { cursor = 0; const tree = mod.exports.default(); effects.splice(0).forEach(effect => effect()); return tree; };
  return { render, requests };
}
const checkbox = (tree, label) => find(tree, n => n.type === "input" && n.props["aria-label"] === label)[0];
const button = (tree, label) => find(tree, n => n.type === "button" && (n.props["aria-label"] === label || text(n) === label))[0];

test("staff and demo roles have no selection or mutation controls", async t => {
  const f = fixture(t, { canWrite: false }); f.render(); await flush(); const tree = f.render();
  assert.equal(find(tree, n => n.type === "input" && n.props.type === "checkbox").length, 0);
  assert.equal(button(tree, "Publish selected"), undefined); assert.equal(button(tree, "Unpublish selected"), undefined);
  assert.equal(find(tree, n => n.props.href === "/admin/products/new").length, 0);
});

test("selection survives layout changes; filters clear it and grid checkboxes are outside product links", async t => {
  const f = fixture(t); f.render(); await flush(); let tree = f.render();
  checkbox(tree, "Select Product one").props.onChange({ target: { checked: true } }); tree = f.render();
  button(tree, "Grid view").props.onClick(); tree = f.render();
  assert.equal(checkbox(tree, "Select Product one").props.checked, true);
  assert.equal(find(tree, n => n.type === "a" && find(n, child => child.type === "input").length).length, 0);
  checkbox(tree, "Select Product two").props.onChange({ target: { checked: true } }); tree = f.render();
  assert.match(text(tree), /2 selected/);
  find(tree, n => n.props["aria-label"] === "Search products")[0].props.onChange({ target: { value: "SKU-one" } }); tree = f.render();
  assert.equal(checkbox(tree, "Select Product one").props.checked, false); assert.equal(checkbox(tree, "Select Product two"), undefined);
  checkbox(tree, "Select all matching products").props.onChange({ target: { checked: true } }); tree = f.render();
  await button(tree, "Publish selected").props.onClick();
  assert.deepEqual(f.requests[0], { productIds: ["one"], status: "published" });
});

test("partial failures stay selected for retry and an in-flight batch cannot be sent twice", async t => {
  let finish; const pending = new Promise(resolve => { finish = resolve; });
  const f = fixture(t, { mutate: () => pending }); f.render(); await flush(); let tree = f.render();
  checkbox(tree, "Select all matching products").props.onChange({ target: { checked: true } }); tree = f.render();
  const publish = button(tree, "Publish selected"); publish.props.onClick(); publish.props.onClick();
  assert.equal(f.requests.length, 1); tree = f.render();
  assert.equal(button(tree, "Publishing…").props.disabled, true);
  assert.equal(find(tree, n => n.props["aria-label"] === "Search products")[0].props.disabled, true);
  assert.ok(find(tree, n => n.type === "input" && n.props.type === "checkbox").every(n => n.props.disabled));
  finish({ status: "published", updated: 1, unchanged: 0, failed: 1, items: [
    { id: "one", title: "Renamed product", outcome: "updated", status: "published", updatedAt: 2 },
    { id: "two", title: "Product two", outcome: "failed", status: null, updatedAt: null, error: "Set a price before publishing." },
  ] }); await flush(); tree = f.render();
  assert.equal(checkbox(tree, "Select Renamed product").props.checked, false); assert.equal(checkbox(tree, "Select Product two").props.checked, true);
  assert.match(text(tree), /1 published · 0 already published · 1 failed/); assert.match(text(tree), /Set a price before publishing/);
  button(tree, "Unpublish selected").props.onClick();
  assert.deepEqual(f.requests.at(-1), { productIds: ["two"], status: "draft" });
});

test("select all caps a batch at 100 and prevents adding another product", async t => {
  const f = fixture(t, { products: Array.from({ length: 101 }, (_, i) => product(`item-${i}`)) }); f.render(); await flush(); let tree = f.render();
  checkbox(tree, "Select first 100 matching products").props.onChange({ target: { checked: true } }); tree = f.render();
  assert.match(text(tree), /100 selected/); assert.equal(checkbox(tree, "Select Product item-100").props.disabled, true);
  button(tree, "Unpublish selected").props.onClick(); assert.equal(f.requests[0].productIds.length, 100); assert.equal(f.requests[0].status, "draft");
});


test("cached update badges and selected upgrade review are available without mutating templates", async t => {
 const models=[{...product("one"),sourceKind:"model",customizationMode:"full_custom"},{...product("two"),sourceKind:"model",customizationMode:"full_custom"},product("manual")];
 const modelUpdates={one:{productId:"one",currentVersion:2,latestVersion:3,state:"available",needsCheck:false},two:{productId:"two",currentVersion:3,latestVersion:3,state:"current",needsCheck:false}};
 const f=fixture(t,{products:models,modelUpdates});f.render();await flush();let tree=f.render();
 assert.match(text(tree),/1 product update available/);assert.equal(f.requests.length,0);
 checkbox(tree,"Select Product one").props.onChange({target:{checked:true}});tree=f.render();
 checkbox(tree,"Select Product manual").props.onChange({target:{checked:true}});tree=f.render();
 button(tree,"Review upgrades (1)").props.onClick();tree=f.render();
 assert.deepEqual(find(tree,n=>n.type==="ModelUpgradeDialog")[0].props.productIds,["one"]);
 assert.equal(f.requests.length,0);
});

test("background metadata checks keep list search and selection usable and read-only users never check upstream", async t => {
 const models=[{...product("one"),sourceKind:"model",customizationMode:"full_custom"}],modelUpdates={one:{productId:"one",currentVersion:2,latestVersion:null,state:"unknown",needsCheck:true}};
 let finish;const f=fixture(t,{products:models,modelUpdates,mutate:()=>new Promise(resolve=>{finish=resolve;})});f.render();await flush();f.render();let tree=f.render();
 assert.deepEqual(f.requests[0],{action:"check",productIds:["one"],force:false});
 assert.equal(find(tree,n=>n.props["aria-label"]==="Search products")[0].props.disabled,false);assert.equal(checkbox(tree,"Select Product one").props.disabled,false);
 finish({updates:{one:{...modelUpdates.one,latestVersion:3,state:"available",needsCheck:false}}});await flush();tree=f.render();assert.match(text(tree),/1 product update available/);
 const readOnly=fixture(t,{products:models,modelUpdates,canWrite:false});readOnly.render();await flush();tree=readOnly.render();assert.equal(readOnly.requests.length,0);assert.equal(button(tree,"Check all updates"),undefined);assert.equal(button(tree,"Review upgrades (0)"),undefined);
});
