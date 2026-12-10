import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { easyCustomizationFields, validateEasyCustomization } from "../lib/easy-customization.ts";

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}${id.includes("components/") ? ".tsx" : ".ts"}`) : resolve(dirname(file), `${id}${file.includes("components/") ? ".tsx" : ".ts"}`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/auth.ts")) return { customerFromRequest: () => null };
      if (path === resolve("lib/server/customization.ts")) return {};
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, file);
    return mod.exports;
  }
  return { db, load, NextRequest: createRequire(import.meta.url)("next/server").NextRequest };
}

const text = (id = "name", extra = {}) => ({ layer_id: id, type: "text", label: "Your name", max_length: 12,
  permissions: { edit: true, font: false, color: true, move: false, resize: false }, ...extra });
const image = { layer_id: "photo", type: "image", label: "Your photo", permissions: { replace: true, move: false, resize: false, rotate: false, delete: false } };

test("approved public fields become real product controls with explicit permissions", () => {
  const fields = easyCustomizationFields({ fields: [text(), image] });
  assert.deepEqual(fields.map((field) => [field.id, field.type, field.label]), [["name", "text", "Your name"], ["photo", "image", "Your photo"]]);
  assert.equal(fields[0].maxLength, 12);
  assert.equal(fields[0].permissions.edit, true);
  assert.equal(fields[0].permissions.replace, false);
  assert.equal(fields[1].permissions.replace, true);
  assert.equal(fields[1].permissions.color, false);
});
test("missing or malformed schemas fail closed rather than exposing fixture controls", () => {
  for (const schema of [null, {}, { fields: "bad" }, { fields: [text(), text()] },
    { fields: [text("name", { max_length: 0 })] }, { fields: [text("name", { max_length: 501 })] },
    { fields: [text("name", { permissions: null })] }, { fields: [text("name", { type: "unknown" })] }, { fields: [text("name", { type: ["text"] })] },
    { fields: Array.from({ length: 101 }, (_, index) => text(String(index))) }]) assert.deepEqual(easyCustomizationFields(schema), []);
});
test("truthy strings and cross-type permissions do not unlock changes", () => {
  const fields = easyCustomizationFields({ fields: [text("name", { permissions: { edit: "true", replace: true, color: 1 } }),
    { ...image, permissions: { edit: true, color: true, replace: false } }] });
  assert.equal(fields[0].permissions.edit, false);
  assert.equal(fields[0].permissions.replace, false);
  assert.equal(fields[0].permissions.color, false);
  assert.equal(fields[1].permissions.edit, false);
  assert.equal(fields[1].permissions.color, false);
});
test("form validation keeps unchanged fields optional and enforces length and permissions", () => {
  const fields = easyCustomizationFields({ fields: [text(), image] });
  assert.equal(validateEasyCustomization(fields, {}), null);
  assert.equal(validateEasyCustomization(fields, { name: { text: "Alex", color: "#123abc" } }), null);
  assert.equal(validateEasyCustomization(fields, { name: { text: "1234567890123" } }) !== null, true);
  assert.equal(validateEasyCustomization(fields, { unknown: { text: "changed" } }) !== null, true);
  assert.equal(validateEasyCustomization(fields, { name: { color: "url(private)" } }) !== null, true);
  assert.equal(validateEasyCustomization(fields, { photo: { text: "not an editable text" } }) !== null, true);
});

test("detail controls require actual design context instead of fabricating public-rule controls", (t) => {
  const { load } = fixture(t);
  const { EasyCustomProductOptions } = load(resolve("components/EasyCustomProductOptions.tsx"));
  const html = renderToStaticMarkup(createElement(EasyCustomProductOptions, { variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  assert.ok(html.includes('Personalization data is unavailable'));
  assert.ok(!html.includes('Locked')); assert.ok(!html.includes('<textarea')); assert.ok(!html.includes('type="file"'));
});
test("pending context hides the whole personalization module including stale variant data", (t) => {
  const { load } = fixture(t);
  const { EasyConfiguredProductOptions } = load(resolve("components/EasyConfiguredProductOptions.tsx"));
  for (const context of [null, { designReference: {} }]) {
    const state = { variantId: "one", context, loading: true, designData: {}, fields: [], choose() {} };
    const html = renderToStaticMarkup(createElement(EasyConfiguredProductOptions, { state, variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
    assert.ok(html.includes("$19.00"));
    assert.ok(html.includes("Add to bag"));
    for (const text of ["Personalize this design", "Free Personalization", "easy-custom-product__panel", "Loading design", "Personalization data is unavailable"]) assert.ok(!html.includes(text), text);
  }
});
test("loaded detail controls render only the fields that the approved context unlocks", (t) => {
  const { load } = fixture(t);
  const { EasyConfiguredProductOptions } = load(resolve("components/EasyConfiguredProductOptions.tsx"));
  const helpers = load(resolve("lib/easy-preview.ts"));
  const context = { capabilities: { editable: true }, customization: { fields: [
    { layer_id: "choice", placementId: "front", type: "image", label: "Image choices", permissions: { replace: true } },
    { layer_id: "photo", placementId: "front", type: "image", label: "Your photo", permissions: { replace: true, move: true } },
    { layer_id: "name", placementId: "front", type: "text", label: "Your name", max_length: 80, permissions: { edit: true, color: true } },
    { layer_id: "free", placementId: "front", type: "text", label: "Free text", max_length: 40, permissions: { edit: true } },
  ] },
    basePlate: { areas: [{ name: "front", display_name: "Front" }] }, designReference: { design_data: { front: { objects: [
      { id: "choice", type: "image", src: "/first", customConfig: { name: "Image choices", options: [{ value: "/first", label: "First" }, { value: "/second", label: "Second" }] } },
      { id: "photo", type: "image", src: "/photo", customConfig: { name: "Your photo", moveable: true } },
      { id: "name", type: "i-text", text: "Alice", fill: "#123abc", customConfig: { name: "Your name", options: [{ value: "Bob" }], enableColor: true, description: "Choose a name" } },
      { id: "free", type: "text", text: "Existing message", customConfig: { name: "Free text", maxCount: 40, hintText: "Your message" } },
    ] } } } };
  const state = { variantId: "one", context, designData: context.designReference.design_data, fields: helpers.easyDesignFields(context), revision: 4,
    loading: false, error: "", patch: async () => {}, choose() {}, move() {}, setBackground() {} };
  const html = renderToStaticMarkup(createElement(EasyConfiguredProductOptions, { state, variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  assert.ok(html.includes('Front')); assert.ok(html.includes('First')); assert.ok(html.includes('Second'));
  assert.ok(html.includes('Alice')); assert.ok(html.includes('aria-haspopup="listbox"')); assert.ok(!html.includes('Choose a name'));
  assert.ok(!html.includes('<select')); assert.ok(html.includes('<textarea'));
  assert.match(html, /<textarea[^>]*aria-label="Free text"[^>]*>Existing message<\/textarea>/);
  assert.ok(html.includes('aria-label="Your name: description"')); assert.ok(html.includes('aria-haspopup="dialog"'));
  assert.ok(html.includes('aria-expanded="false"'));
  assert.ok(html.includes('Replace')); assert.ok(html.includes('Move')); assert.ok(html.includes('maxLength="40"'));
  assert.match(html, /class="easy-custom-product__photo-actions"><button[^>]*class="easy-custom-product__move"[^>]*>Move<\/button><label/);
  assert.match(html, /class="easy-custom-product__place"><h3 class="easy-custom-product__area">Front<\/h3><div class="easy-custom-product__field">/);
  assert.equal((html.match(/class="easy-custom-product__configured-field"/g) ?? []).length, 4);
  assert.ok(html.includes('placeholder="Your message"')); assert.ok(html.includes('type="color"'));
  assert.ok(!html.includes('Locked')); assert.ok(!html.includes('Changes are not saved'));
  assert.ok(!html.includes('Reset this specification')); assert.ok(!html.includes('easy-custom-product__reset'));
  assert.ok(html.indexOf('Your photo') < html.indexOf('Image choices'));
  context.capabilities.editable = false;
  state.fields = helpers.easyDesignFields(context);
  const locked = renderToStaticMarkup(createElement(EasyConfiguredProductOptions, { state, variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  assert.ok(locked.includes('No editable options are configured for this design.'));
  assert.doesNotMatch(locked, /Your photo|Your name|<textarea|type="color"/);
});
test("text font choices preview their font and share one unlabeled row with the background-style color picker", (t) => {
  const { load } = fixture(t);
  const { EasyConfiguredProductOptions } = load(resolve("components/EasyConfiguredProductOptions.tsx"));
  const helpers = load(resolve("lib/easy-preview.ts"));
  const context = { capabilities: { editable: true }, customization: { fields: [
    { layer_id: "text", placementId: "front", type: "text", label: "Name", max_length: 80, permissions: { edit: true, font: true, color: true } },
  ] }, basePlate: { areas: [{ name: "front", display_name: "Front" }] }, designReference: { design_data: { front: { objects: [
    { id: "text", type: "text", text: "Alice", fontFamily: "Example Serif", fontWeight: 400, fontStyle: "italic", fontPath: "/font.woff",
      customConfig: { name: "Name", options: [{ value: "Bob" }], enableColor: true, enableOptionalFont: true, optionalFontList: [
        { family: "Example Serif", files: [{ weight: 400, style: "italic", url: "/font.woff" }] },
      ] } },
  ] } } } };
  const state = { variantId: "one", context, designData: context.designReference.design_data, fields: helpers.easyDesignFields(context), loading: false };
  const html = renderToStaticMarkup(createElement(EasyConfiguredProductOptions, { state, variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  assert.ok(!html.includes('<select')); assert.ok(!html.includes('>Font<')); assert.ok(!html.includes('>Text color<'));
  assert.match(html, /aria-label="Name"[^>]*><span>Alice<\/span>/, 'text choices use the page font, not the artwork font');
  assert.ok(html.includes('font-family:&quot;Example Serif&quot;, sans-serif;font-weight:400;font-style:italic'));
  assert.match(html, /easy-custom-product__text-style.*aria-label="Name: font".*easy-custom-product__color-input is-rainbow is-palette/);
  assert.ok(html.includes('aria-label="Name: color"'));
});
test("global background requires enable and either predefined colors or a custom palette", (t) => {
  const { load } = fixture(t);
  const { EasyConfiguredProductOptions } = load(resolve("components/EasyConfiguredProductOptions.tsx"));
  const state = { variantId: "one", context: { capabilities: { editable: true }, customization: { fields: [], background: true },
    designReference: { background_customized: { enable: true, palette: true, colors: [] } } },
    designData: {}, fields: [], revision: 0, loading: false, error: "" };
  const render = () => renderToStaticMarkup(createElement(EasyConfiguredProductOptions, { state, variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  let html = render();
  assert.ok(html.includes('aria-label="Custom background color"')); assert.ok(html.includes('aria-label="Clear background color"'));
  assert.ok(html.includes('class="easy-custom-product__palette"'));
  assert.ok(html.includes('easy-custom-product__color-input is-rainbow is-palette'));
  assert.ok(html.indexOf('Clear background color') < html.indexOf('Custom background color'));
  assert.ok(!html.includes('easy-custom-product__color-picker')); assert.ok(!html.includes('Choose color'));
  state.context.designReference.background_customized.palette = false;
  html = render();
  assert.ok(!html.includes('Background color')); assert.ok(!html.includes('Clear background color')); assert.ok(!html.includes('Custom background color'));
  assert.ok(html.includes('No editable options are configured for this design.'));
  state.context.designReference.background_customized.colors = ['#123abc'];
  html = render();
  assert.ok(html.includes('Background color')); assert.ok(html.includes('Clear background color')); assert.ok(html.includes('aria-label="Use #123abc"'));
  assert.ok(!html.includes('Custom background color')); assert.ok(!html.includes('No editable options are configured for this design.'));
  state.context.designReference.background_customized.enable = false;
  html = render(); assert.ok(!html.includes('Background color')); assert.ok(!html.includes('Clear background color')); assert.ok(!html.includes('Custom background color'));
});

test("native custom colors mirror Printine's palette and element round buttons", (t) => {
  const { load } = fixture(t);
  const { EasyColorInput } = load(resolve("components/EasyColorInput.tsx"));
  const render = props => renderToStaticMarkup(createElement(EasyColorInput, { label: "Color", onChange() {}, ...props }));
  const palette = render({ palette: true, value: "#00F" });
  assert.ok(palette.includes('is-rainbow is-palette')); assert.ok(palette.includes('<svg'));
  assert.ok(palette.includes('value="#0000ff"')); assert.ok(palette.includes('aria-label="Color"'));
  const element = render({ value: "#123abc" });
  assert.ok(element.includes('background-color:#123abc')); assert.ok(!element.includes('is-rainbow'));
  assert.ok(!element.includes('<svg')); assert.ok(render({ value: "" }).includes('is-rainbow'));
});

test("a detail-page guest can upload privately without first opening the full editor", async (t) => {
  const { load, NextRequest } = fixture(t);
  const upload = load(resolve("app/api/store/customization-images/route.ts"));
  const media = load(resolve("app/api/store/customization-images/[id]/route.ts"));
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const request = (headers = {}) => {
    const form = new FormData(); form.set('image', new File([bytes], 'photo.png', { type: 'image/png' }));
    return new NextRequest('http://shop.test/api/store/customization-images', { method: 'POST', body: form, headers });
  };
  assert.equal((await upload.POST(request())).status, 403);
  assert.equal((await upload.POST(request({ 'x-printine-request': '1', Origin: 'http://evil.test' }))).status, 403);
  const uploaded = await upload.POST(request({ 'x-printine-request': '1' }));
  assert.equal(uploaded.status, 201);
  const ownership = uploaded.headers.get('set-cookie');
  assert.match(ownership, /HttpOnly/i); assert.match(ownership, /SameSite=lax/i);
  const cookie = ownership.split(';')[0]; const photo = await uploaded.json();
  const context = { params: Promise.resolve({ id: photo.id }) };
  assert.equal((await media.GET(new NextRequest('http://shop.test' + photo.url), context)).status, 404);
  const owned = await media.GET(new NextRequest('http://shop.test' + photo.url, { headers: { Cookie: cookie } }), context);
  assert.equal(owned.status, 200); assert.equal(owned.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await owned.arrayBuffer()), bytes);
  const library = upload.GET(new NextRequest('http://shop.test/api/store/customization-images', { headers: { Cookie: cookie } }));
  assert.equal((await library.json()).total, 1);
  const other = await upload.POST(request({ 'x-printine-request': '1' }));
  const otherCookie = other.headers.get('set-cookie').split(';')[0];
  assert.equal((await media.GET(new NextRequest('http://shop.test' + photo.url, { headers: { Cookie: otherCookie } }), context)).status, 404);
});
