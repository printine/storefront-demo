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
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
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

test("detail controls render authorized fields, selected specification and an honest preview boundary", (t) => {
  const { load } = fixture(t);
  const { EasyCustomProductOptions } = load(resolve("components/EasyCustomProductOptions.tsx"));
  const fields = easyCustomizationFields({ fields: [text("name", { permissions: { edit: true, color: true, font: true, move: true, resize: true } }), image, text("locked", { permissions: {} })] });
  const html = renderToStaticMarkup(createElement(EasyCustomProductOptions, { fields,
    variants: [{ id: "one", title: "Small", priceCents: 1900 }, { id: "two", title: "Large", priceCents: 2200 }], initialVariantId: "two" }));
  assert.ok(html.includes('Personalize this design'));
  assert.ok(html.includes('$22.00'));
  assert.equal((html.match(/<textarea\b/g) ?? []).length, 1);
  assert.equal((html.match(/type="file"/g) ?? []).length, 1);
  assert.ok(html.includes('maxLength="12"'));
  assert.equal((html.match(/type="color"/g) ?? []).length, 1);
  assert.ok(html.includes('aria-label="Your name: text color"'));
  assert.ok(html.includes('easy-custom-product__color-swatch is-unset'));
  assert.ok(html.includes('Choose color'));
  assert.ok(html.includes('Locked'));
  assert.ok(html.includes('Preview unavailable. Changes are not saved.'));
  for (const extra of ['Font changes are permitted', 'Position adjustments need', 'original text is not provided', 'Original design photo', 'aria-describedby=']) assert.ok(!html.includes(extra));
  const empty = renderToStaticMarkup(createElement(EasyCustomProductOptions, { fields: [], variants: [{ id: "one", title: "Small", priceCents: 1900 }] }));
  assert.ok(empty.includes('No personalization options.'));
  assert.ok(!empty.includes('<textarea'));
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
