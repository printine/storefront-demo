import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

function loadModule(name) {
  const file = resolve(`components/${name}.tsx`), mod = new Module(file), require = createRequire(file);
  mod.require = id => id === "next/dynamic" ? () => () => null : id.startsWith("./") ? loadModule(id.slice(2)) : require(id);
  mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, file);
  return mod.exports;
}
const loadComponent = name => loadModule(name)[name];
const Gallery = loadComponent("StoreProductGallery");
const Loading = loadComponent("EasyPreviewLoading");
const media = [
  { id: "front", type: "image", url: "/front.png", name: "Front" },
  { id: "back", type: "image", url: "/back.png", name: "Back" },
];
const render = props => renderToStaticMarkup(createElement(Gallery, { images: [], title: "Product", media, ...props }));

test("regular product gallery retains zoom, image count and large-image arrows", () => {
  const html = render({});
  for (const text of ["View larger", 'aria-label="Enlarge Front"', "Previous product media", "Next product media", "Media 1 of 2"]) assert.ok(html.includes(text), text);
});
test("semi preview hides all large-image controls but preserves selectable thumbnails", () => {
  const html = render({ minimalPreview: true });
  for (const text of ["View larger", "Enlarge Front", "Previous product media", "Next product media", "product-gallery__count", "aria-haspopup"]) assert.ok(!html.includes(text), text);
  for (const text of ["product-gallery__preview", 'aria-label="Show Front" aria-pressed="true"', 'aria-label="Show Back" aria-pressed="false"']) assert.ok(html.includes(text), text);
});
test("render loading lives inside the large-image stage, before the thumbnail row", () => {
  const html = render({ minimalPreview: true, stageOverlay: createElement(Loading, { image: "/base.png" }) });
  assert.match(html, /product-gallery__stage.*easy-custom-preview__loading/s);
  assert.match(html, /easy-custom-preview__loading-icon.*<\/svg><\/div><\/div><\/div><\/div><div class="product-gallery__thumbnail-row"/s);
  assert.ok(html.includes('src="/base.png"'));
});
test("loading matches Printine's six colored particles and sparkles without visible text", () => {
  const html = renderToStaticMarkup(createElement(Loading));
  assert.ok(html.includes('role="status" aria-label="Rendering preview"'));
  assert.equal((html.match(/class="easy-custom-preview__loading-particle"/g) || []).length, 6);
  assert.ok(html.includes('width="36" height="36"'));
  assert.ok(!html.includes("Rendering preview…"));
  assert.ok(!html.includes('loading-image'));
  assert.equal(html.replace(/<[^>]*>/g, ""), "");
});
test("empty gallery can still display the image rendering overlay", () => {
  const html = render({ media: [], stageOverlay: createElement(Loading) });
  assert.ok(html.includes("product-gallery__stage"));
  assert.ok(html.includes('aria-label="Rendering preview"'));
});
