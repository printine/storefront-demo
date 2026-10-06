import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const owner = { kind: "customer", id: "customer-a" };
const png = () => { const bytes = new Uint8Array(48); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); return bytes; };
function fixture(t) {
  globalThis.__printineCustomizationManifests?.clear();
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const frame = { x: 0, y: 0, width: 100, height: 100 };
  const state = {
    product: { id: "product", status: "published", sourceKind: "model", customizationMode: "full_custom", sourceId: "model", sourceVersion: 2,
      sourceAppId: "app", sourceEnvironment: "development", variants: [{ id: "variant", sourceVariantId: "remote", status: "active", priceCents: 2500 }] },
    connection: { connected: true, appId: "app", environment: "development", apiBaseUrl: "http://127.0.0.1:18794" },
    manifest: { id: "model", version: 2, variants: [{ id: "remote" }], placements: [{ id: "placement", widthMm: 20, heightMm: 20 }],
      assetFiles: { background: { fileName: "background.webp" } },
      views: ["front", "unrenderable", "back"].map(id => ({ id, name: id, layers: id === "unrenderable" ? [] : [{ id: `${id}-bg`, role: "background", assetId: "background", frame }] })) },
    requests: [], version: 2,
  };
  db.exec("INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,title,slug,created_at,updated_at) VALUES('product','model','full_custom','model',2,'Shoe','shoe',1,1)");
  db.exec("INSERT INTO store_product_variants(id,product_id,title,sku) VALUES('variant','product','35','SKU')");
  db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,
    placement_ids_json,design_reference_json,revision,created_at,updated_at) VALUES('draft','customer','customer-a','product','variant','model',2,'app','development',?,?,3,1,1)`)
    .run(JSON.stringify(["placement"]), JSON.stringify({ sourceVariantId: "remote", design_data: { placement: { objects: [{ type: "image" }] } } }));
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".")) return require(id);
      const path = resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/products.ts")) return { getProduct: id => id === state.product.id ? state.product : null };
      if (path === resolve("lib/server/printine.ts")) return { connectionStatus: () => state.connection,
        printineRequest: async path => { state.requests.push(path); return Response.json(path.includes("/manifest?") ? state.manifest : { id: "model", publishedVersion: state.version }); } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, state, previews: load(resolve("lib/server/customization-previews.ts")), context: load(resolve("lib/server/customization.ts")) };
}

test("legacy saved cover gains real per-view images in manifest order, skipping unrenderable views", async t => {
  const { previews, context, db, state } = fixture(t);
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  const selection = await context.customizationContext("product", "variant");
  let saved = previews.currentPreviewForProduct(owner, selection);
  assert.deepEqual(saved.views.map(view => [view.viewId, view.renderId]), [["front", 1], ["back", 3]]);
  assert.equal(saved.views[0].previewUrl, saved.previewUrl);
  assert.equal(saved.views[1].previewUrl, null);
  assert.ok(saved.designData);
  const result = await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png");
  assert.ok(result.previewUrl.endsWith("&viewId=back"));
  saved = previews.currentPreviewForProduct(owner, selection);
  assert.equal(saved.views.length, 2); assert.ok(saved.views.every(view => view.previewUrl)); assert.equal(saved.designData, undefined);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_previews").get().n, 1);
  assert.ok(state.requests.every(path => path.includes("/v1/models/model")));
});

test("additional design angles are private, revision scoped, immutable, and do not replace the approved primary", async t => {
  const { previews } = fixture(t); const original = png();
  previews.saveCustomizationPreview(owner, "draft", 3, original, "image/png");
  await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", original, "image/png");
  await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", original, "image/png");
  assert.equal(previews.previewForDraftView({ kind: "customer", id: "other" }, "draft", 3, "back"), null);
  assert.equal(previews.previewForDraftView(owner, "draft", 2, "back"), null);
  assert.equal(previews.previewForDraftView(owner, "draft", 3, "unknown"), null);
  const changed = png(); changed[40] = 1;
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "back", changed, "image/png"), error => error.status === 409);
  assert.deepEqual(previews.previewBytesForDraftRevision("draft", 3).bytes, original);
});

test("first rendered view creates a primary for an old draft with no preview", async t => {
  const { previews } = fixture(t);
  const result = await previews.saveCustomizationPreviewView(owner, "draft", 3, "front", png(), "image/png");
  assert.equal(result.primaryPreviewUrl, "/api/store/customizations/draft/preview?revision=3");
  assert.ok(previews.previewBytesForDraftRevision("draft", 3));
});

test("writes reject another owner, stale revisions, unknown views, MIME mismatches and changed Model publications", async t => {
  const { previews, state, db } = fixture(t);
  await assert.rejects(previews.saveCustomizationPreviewView({ kind: "customer", id: "other" }, "draft", 3, "back", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 2, "back", png(), "image/png"), error => error.status === 409);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "unknown", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "unrenderable", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/webp"), error => error.status === 400);
  state.version = 3;
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png"), error => error.status === 409);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_views").get().n, 0);
});

test("context reads coalesce canvas-asset requests while source and App changes fail closed", async t => {
  const { context, state } = fixture(t);
  const selections = await Promise.all(Array.from({ length: 8 }, () => context.customizationContext("product", "variant")));
  assert.ok(selections.every(Boolean)); assert.equal(state.requests.length, 2);
  state.version = 3;
  assert.equal(await context.customizationContext("product", "variant", true), null);
  state.connection.appId = "another";
  assert.equal(await context.customizationContext("product", "variant"), null);
});
