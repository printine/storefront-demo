import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const owner = { kind: "customer", id: "customer-a" };
const png = () => { const bytes = new Uint8Array(48); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); return bytes; };
function fixture(t, cloudflare = false) {
  globalThis.__printineCustomizationManifests?.clear();
  const native = new DatabaseSync(":memory:"); native.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => native.close());
  let db = native;
  const storageQueries = [];
  if (cloudflare) {
    const file = resolve("cloudflare/durable-database.ts");
    const mod = new Module(file); mod.require = createRequire(file);
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
    let transaction = 0;
    const storage = { sql: { exec(query, ...values) {
      storageQueries.push(query);
      const rows = native.prepare(query).all(...values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value))
        .map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
          value instanceof Uint8Array ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value])));
      return { toArray: () => rows, [Symbol.iterator]: function* () { yield* rows; } };
    } }, transactionSync(work) {
      const name = "tx" + (++transaction); native.exec("SAVEPOINT " + name);
      try { const result = work(); native.exec("RELEASE " + name); return result; }
      catch (error) { native.exec("ROLLBACK TO " + name + "; RELEASE " + name); throw error; }
    } };
    db = new mod.exports.DurableDatabase(storage);
  }
  db.prepare("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('customer-a','Alex','Buyer','alex@example.invalid',1,1)").run();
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
      if (id === "@/lib/server/customization-drafts") return { ...load(resolve("lib/server/customization-drafts.ts")), customizationOwners: () => state.owners ?? [owner] };
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/auth.ts")) return { customerFromRequest: () => null };
      if (path === resolve("lib/server/products.ts")) return { getProduct: id => id === state.product.id ? state.product : null };
      if (path === resolve("lib/server/printine.ts")) return { connectionStatus: () => state.connection,
        printineRequest: async path => { state.requests.push(path); return Response.json(path.includes("/manifest?") ? state.manifest : { id: "model", publishedVersion: state.version }); } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, native, storageQueries, state, previews: load(resolve("lib/server/customization-previews.ts")), context: load(resolve("lib/server/customization.ts")),
    drafts: load(resolve("lib/server/customization-drafts.ts")), reuse: load(resolve("lib/server/customization-reuse.ts")),
    cart: load(resolve("lib/server/cart-design-validation.ts")), load };
}

function reuseFixture(t) {
  const fixtureData = fixture(t);
  const { db, state, previews } = fixtureData;
  state.product.variants.push({ id: "variant-36", sourceVariantId: "remote-36", status: "active", priceCents: 2700 });
  state.manifest.variants.push({ id: "remote-36" });
  db.exec("INSERT INTO store_product_variants(id,product_id,title,sku,source_variant_id,status,price_cents) VALUES('variant-36','product','36','DIFFERENT-SKU','remote-36','active',2700)");
  db.exec("UPDATE store_products SET status='published', source_app_id='app', source_environment='development' WHERE id='product'");
  const reference = { schemaVersion: 1, modelId: "model", modelVersion: 2, variantId: "variant", sourceVariantId: "remote",
    print_areas: state.manifest.placements.map(area => ({ ...area, maskAssetId: null })),
    design_data: { placement: { objects: [{ type: "text", text: "My shoe design" }] } },
    background_customized: { placement: "#eeeeee" }, is_partially_customized: 1 };
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'").run(JSON.stringify(reference));
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  return { ...fixtureData, reference };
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
  assert.ok(result.previewUrl.endsWith("&viewId=back&rendererVersion=default-print-material-v4"));
  saved = previews.currentPreviewForProduct(owner, selection);
  assert.equal(saved.views.length, 2); assert.ok(saved.views.every(view => view.previewUrl)); assert.equal(saved.designData, undefined);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_previews").get().n, 1);
  assert.ok(state.requests.every(path => path.includes("/v1/models/model")));
});

test("gallery summary shows cached images without sending a large editable design or reading image BLOBs", async t => {
  const { previews, context, db } = fixture(t);
  const designData = { placement: { objects: [{ type: "group", label: "x".repeat(18 * 1024 * 1024) }] } };
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'")
    .run(JSON.stringify({ sourceVariantId: "remote", design_data: designData }));
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  const selection = await context.customizationContext("product", "variant");
  const prepare = db.prepare.bind(db);
  const queries = [];
  db.prepare = sql => { queries.push(sql); return prepare(sql); };
  const summary = previews.currentPreviewForProduct(owner, selection, "draft", false);
  assert.equal(summary.needsRender, true);
  assert.equal(summary.designData, undefined);
  assert.ok(summary.previewUrl);
  assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 1024);
  assert.ok(queries.every(sql => !/SELECT\s+(?:\*|bytes)/i.test(sql)));
  assert.ok(queries.every(sql => !sql.includes("SELECT design_reference_json")));
  const complete = previews.currentPreviewForProduct(owner, selection, "draft");
  assert.deepEqual(complete.designData, designData);
  assert.equal(previews.currentPreviewForProduct({ kind: "customer", id: "other" }, selection, "draft", false), null);
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'")
    .run(JSON.stringify({ sourceVariantId: "changed", design_data: designData }));
  assert.equal(previews.currentPreviewForProduct(owner, selection, "draft", false), null);
});

test("fully cached gallery returns only metadata on repeat visits, including the legacy read", async t => {
  const { previews, context, db } = fixture(t);
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png");
  const selection = await context.customizationContext("product", "variant");
  const prepare = db.prepare.bind(db);
  const queries = [];
  db.prepare = sql => { queries.push(sql); return prepare(sql); };
  const saved = previews.currentPreviewForProduct(owner, selection);
  assert.equal(saved.needsRender, false);
  assert.equal(saved.designData, undefined);
  assert.ok(saved.views.every(view => view.previewUrl));
  assert.ok(queries.every(sql => !/SELECT\s+(?:\*|bytes)/i.test(sql)));
  assert.ok(queries.every(sql => !sql.includes("SELECT design_reference_json")));
});

test("Cloudflare chunked designs return a small gallery summary and cache only content-scoped metadata", async t => {
  const { previews, context, db, native, storageQueries } = fixture(t, true);
  const designData = { placement: { objects: [{ type: "group", label: "x".repeat(18 * 1024 * 1024) }] } };
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'")
    .run(JSON.stringify({ sourceVariantId: "remote", design_data: designData }));
  assert.match(native.prepare("SELECT design_reference_json FROM customization_drafts").get().design_reference_json, /^PRINTINE_BLOB_V1:/);
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  const selection = await context.customizationContext("product", "variant");
  const summary = previews.currentPreviewForProduct(owner, selection, "draft", false);
  assert.ok(summary.previewUrl); assert.equal(summary.needsRender, true);
  assert.equal(summary.designData, undefined); assert.ok(Buffer.byteLength(JSON.stringify(summary)) < 1024);
  storageQueries.length = 0;
  assert.deepEqual(previews.currentPreviewForProduct(owner, selection, "draft", false), summary);
  assert.ok(storageQueries.every(sql => !sql.includes("SELECT bytes FROM _printine_blob_chunks")));
  assert.ok(storageQueries.every(sql => !sql.includes("SELECT design_reference_json")));
  assert.equal(previews.currentPreviewForProduct({ kind: "customer", id: "other" }, selection, "draft", false), null);
  assert.deepEqual(previews.currentPreviewForProduct(owner, selection, "draft").designData, designData);
  // Same draft/revision but changed content must invalidate the small cache.
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'")
    .run(JSON.stringify({ sourceVariantId: "changed", design_data: designData }));
  assert.equal(previews.currentPreviewForProduct(owner, selection, "draft", false), null);
  db.prepare("UPDATE customization_drafts SET design_reference_json=? WHERE id='draft'").run("malformed document");
  assert.equal(previews.currentPreviewForProduct(owner, selection, "draft", false), null);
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

test("renderer upgrades ignore legacy and older-version angles without replacing designs or approved images", async t => {
  const { previews, context, db, native } = fixture(t);
  const original = png(), incorrect = png(); incorrect[40] = 17;
  previews.saveCustomizationPreview(owner, "draft", 3, original, "image/png");
  db.prepare(`INSERT INTO customization_preview_views
    (draft_id,revision,view_id,owner_kind,owner_id,mime_type,bytes,created_at)
    VALUES('draft',3,'back','customer','customer-a','image/png',?,1)`).run(incorrect);
  db.prepare(`INSERT INTO customization_preview_view_versions
    (draft_id,revision,view_id,renderer_version,owner_kind,owner_id,mime_type,bytes,created_at)
    VALUES('draft',3,'back','placement-colors-v2','customer','customer-a','image/png',?,1)`).run(incorrect);
  const draft = db.prepare("SELECT * FROM customization_drafts").get();
  const primary = db.prepare("SELECT * FROM customization_previews").get();
  const legacy = db.prepare("SELECT * FROM customization_preview_views").get();
  const oldVersion = db.prepare("SELECT * FROM customization_preview_view_versions WHERE renderer_version='placement-colors-v2'").get();
  // Running the additive schema on an existing database must preserve all old inputs/images.
  native.exec(readFileSync("db/schema.sql", "utf8"));
  const selection = await context.customizationContext("product", "variant");
  const summary = previews.currentPreviewForProduct(owner, selection, "draft", false);
  assert.equal(summary.rendererVersion, "default-print-material-v4");
  assert.equal(summary.views[0].previewUrl, summary.previewUrl);
  assert.equal(summary.views[1].previewUrl, null);
  assert.equal(summary.needsRender, true);
  assert.equal(summary.designData, undefined);
  const regenerated = await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", original, "image/png");
  assert.equal(regenerated.rendererVersion, "default-print-material-v4");
  assert.match(regenerated.previewUrl, /rendererVersion=default-print-material-v4$/);
  assert.equal(previews.currentPreviewForProduct(owner, selection).needsRender, false);
  assert.deepEqual(previews.previewForDraftView(owner, "draft", 3, "back").bytes, original);
  assert.equal(previews.previewForDraftView(owner, "draft", 3, "back", "placement-colors-v2"), null);
  assert.deepEqual(db.prepare("SELECT * FROM customization_drafts").get(), draft);
  assert.deepEqual(db.prepare("SELECT * FROM customization_previews").get(), primary);
  assert.deepEqual(db.prepare("SELECT * FROM customization_preview_views").get(), legacy);
  assert.deepEqual(db.prepare("SELECT * FROM customization_preview_view_versions WHERE renderer_version='placement-colors-v2'").get(), oldVersion);
});

test("an outdated renderer cannot write a single angle or batch into the current version", async t => {
  const { previews, db, state } = fixture(t);
  for (const version of ["", "old-renderer", "placement-colors-v2", "placement-colors-v3", "placement-blend-v3"]) {
    await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png", version), error => error.status === 409);
    await assert.rejects(previews.saveCustomizationPreviewViews(owner, "draft", 3, [{ viewId: "back", bytes: png(), mimeType: "image/png" }], version), error => error.status === 409);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_view_versions").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_views").get().n, 0);
  assert.equal(state.requests.length, 0, "reject stale uploads before Model or image preparation");
});

test("the preview HTTP route requires the current renderer for derived GET/POST while primary previews stay compatible", async t => {
  const { previews, db, state, load } = fixture(t);
  const { NextRequest } = createRequire(import.meta.url)("next/server");
  const route = load(resolve("app/api/store/customizations/[id]/preview/route.ts"));
  const context = { params: Promise.resolve({ id: "draft" }) };
  const base = "https://shop.test/api/store/customizations/draft/preview?revision=3";
  const request = (suffix, method = "GET", type = "image/png") => new NextRequest(base + suffix, {
    method, ...(method === "POST" ? { headers: { "content-type": type, "x-printine-request": "1", origin: "https://shop.test" }, body: png() } : {}),
  });
  previews.saveCustomizationPreview(owner, "draft", 3, png(), "image/png");
  const primary = db.prepare("SELECT * FROM customization_previews").get();
  for (const suffix of ["&viewId=back", "&viewId=back&rendererVersion=old-renderer", "&viewId=back&rendererVersion=placement-colors-v2", "&viewId=back&rendererVersion=placement-blend-v3"]) {
    assert.equal((await route.GET(request(suffix), context)).status, 404);
    assert.equal((await route.POST(request(suffix, "POST"), context)).status, 409);
  }
  assert.equal((await route.POST(request("", "POST", "multipart/form-data; boundary=old-tab"), context)).status, 409);
  assert.equal(state.requests.length, 0);
  const suffix = "&viewId=back&rendererVersion=default-print-material-v4";
  const saved = await route.POST(request(suffix, "POST"), context);
  assert.equal(saved.status, 201);
  assert.equal((await saved.json()).rendererVersion, "default-print-material-v4");
  const image = await route.GET(request(suffix), context);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), png());
  assert.equal((await route.GET(request(""), context)).status, 200);
  assert.equal((await route.POST(request("", "POST"), context)).status, 201);
  assert.deepEqual(db.prepare("SELECT * FROM customization_previews").get(), primary);
  const form = new FormData(); form.set("front", new Blob([png()], { type: "image/png" }), "front.png");
  const batch = await route.POST(new NextRequest(base + "&rendererVersion=default-print-material-v4", {
    method: "POST", headers: { "x-printine-request": "1", origin: "https://shop.test" }, body: form,
  }), context);
  assert.equal(batch.status, 201);
  assert.equal((await batch.json()).rendererVersion, "default-print-material-v4");
  assert.deepEqual(db.prepare("SELECT * FROM customization_previews").get(), primary);
  state.owners = [{ kind: "customer", id: "someone-else" }];
  assert.equal((await route.GET(request(suffix), context)).status, 404);
  assert.equal((await route.POST(request(suffix, "POST"), context)).status, 404);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_view_versions").get().n, 2);
});

test("first rendered view creates a primary for an old draft with no preview", async t => {
  const { previews } = fixture(t);
  const result = await previews.saveCustomizationPreviewView(owner, "draft", 3, "front", png(), "image/png");
  assert.equal(result.primaryPreviewUrl, "/api/store/customizations/draft/preview?revision=3");
  assert.ok(previews.previewBytesForDraftRevision("draft", 3));
});

test("writes reject invalid owners, revisions, views and MIME; newer publications keep the pinned template usable", async t => {
  const { previews, state, db } = fixture(t);
  await assert.rejects(previews.saveCustomizationPreviewView({ kind: "customer", id: "other" }, "draft", 3, "back", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 2, "back", png(), "image/png"), error => error.status === 409);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "unknown", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "unrenderable", png(), "image/png"), error => error.status === 404);
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/webp"), error => error.status === 400);
  state.version = 3;
  await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png");
  state.manifest.version = 3;
  await assert.rejects(previews.saveCustomizationPreviewView(owner, "draft", 3, "front", png(), "image/png"), error => error.status === 409);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_view_versions").get().n, 1);
});

test("context reads coalesce canvas-asset requests while source and App changes fail closed", async t => {
  const { context, state } = fixture(t);
  const selections = await Promise.all(Array.from({ length: 8 }, () => context.customizationContext("product", "variant")));
  assert.ok(selections.every(Boolean)); assert.equal(state.requests.length, 2);
  state.version = 3;
  assert.equal((await context.customizationContext("product", "variant", true)).manifest.version, 2);
  state.manifest.version = 3;
  assert.equal(await context.customizationContext("product", "variant", true), null);
  state.connection.appId = "another";
  assert.equal(await context.customizationContext("product", "variant"), null);
});

test("a compatible size gets an independent design, all preview angles, and the correct fulfillment variant", async t => {
  const { context, reuse, previews, cart, db, reference } = reuseFixture(t);
  await previews.saveCustomizationPreviewView(owner, "draft", 3, "back", png(), "image/png");
  const targetContext = await context.customizationContext("product", "variant-36");
  assert.equal(reuse.reusableDraftForProduct([owner], targetContext).id, "draft");
  const result = reuse.reuseDraftForVariant(owner, [owner], targetContext, "draft");
  assert.notEqual(result.id, "draft"); assert.equal(result.revision, 2);
  assert.deepEqual(result.designReference.design_data, reference.design_data);
  assert.deepEqual(result.designReference.background_customized, reference.background_customized);
  assert.equal(result.designReference.is_partially_customized, 1);
  assert.equal(result.designReference.variantId, "variant-36"); assert.equal(result.designReference.sourceVariantId, "remote-36");
  const saved = previews.currentPreviewForProduct(owner, targetContext, result.id);
  assert.ok(saved.previewUrl.includes(result.id)); assert.ok(saved.views.every(view => view.previewUrl));
  assert.deepEqual(previews.previewForDraftRevision(owner, result.id, 2).bytes, png());
  const line = { productId: "product", variantId: "variant-36", personalizationMode: "full_custom", designSessionId: result.id, designReference: "2" };
  assert.equal(cart.validCartDesigns([line], [owner]), true);
  assert.equal(cart.validCartDesigns([{ ...line, variantId: "variant" }], [owner]), false);
  const original = db.prepare("SELECT revision, variant_id, design_reference_json FROM customization_drafts WHERE id='draft'").get();
  assert.equal(original.revision, 3); assert.equal(original.variant_id, "variant");
  assert.deepEqual(JSON.parse(original.design_reference_json), reference);
});

test("reuse fills an empty size draft and repeated requests preserve a separately edited target", async t => {
  const { context, reuse, drafts, db } = reuseFixture(t);
  const selection = await context.customizationContext("product", "variant-36");
  const empty = drafts.createOrLoadDraft(owner, selection);
  const first = reuse.reuseDraftForVariant(owner, [owner], selection, "draft");
  assert.equal(first.id, empty.id);
  const edited = { ...first.designReference, design_data: { placement: { objects: [{ type: "text", text: "Size 36 only" }] } } };
  db.prepare("UPDATE customization_drafts SET design_reference_json=?, revision=3 WHERE id=?").run(JSON.stringify(edited), first.id);
  const again = reuse.reuseDraftForVariant(owner, [owner], selection, "draft");
  assert.equal(again.id, first.id); assert.equal(again.revision, 3); assert.deepEqual(again.designReference, edited);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_drafts").get().n, 2);
});

test("reuse rejects foreign owners, a different model/version/App/environment/geometry, and changed source mappings", async t => {
  const { context, reuse, state, db } = reuseFixture(t);
  const selection = await context.customizationContext("product", "variant-36");
  assert.equal(reuse.reusableDraftForProduct([{ kind: "customer", id: "other" }], selection), null);
  assert.throws(() => reuse.reuseDraftForVariant(owner, [{ kind: "customer", id: "other" }], selection, "draft"), error => error.status === 409);
  for (const changed of [
    { ...selection, manifest: { ...selection.manifest, id: "other-model" } },
    { ...selection, manifest: { ...selection.manifest, version: 3 } },
    { ...selection, product: { ...selection.product, sourceAppId: "other-app" } },
    { ...selection, product: { ...selection.product, sourceEnvironment: "live" } },
    { ...selection, manifest: { ...selection.manifest, placements: [{ ...selection.manifest.placements[0], widthMm: 30 }] } },
    { ...selection, manifest: { ...selection.manifest, placements: [{ ...selection.manifest.placements[0], maskAssetId: "different-mask" }] } },
  ]) assert.equal(reuse.reusableDraftForProduct([owner], changed), null);
  state.product.variants[0].sourceVariantId = "replaced-variant";
  assert.equal(reuse.reusableDraftForProduct([owner], selection), null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_drafts").get().n, 1);
});

test("a saved preview is required and an explicit source never falls back to another shopper design", async t => {
  const { context, reuse, db } = reuseFixture(t);
  const selection = await context.customizationContext("product", "variant-36");
  assert.equal(reuse.reusableDraftForProduct([owner], selection, "missing"), null);
  db.exec("DELETE FROM customization_previews");
  assert.equal(reuse.reusableDraftForProduct([owner], selection), null);
});

test("an owned guest design can be cloned into a signed-in account without sharing the new preview", async t => {
  const { context, reuse, previews, db } = reuseFixture(t);
  const guest = { kind: "guest", id: "guest-token-hash" };
  db.prepare("UPDATE customization_drafts SET owner_kind=?,owner_id=? WHERE id='draft'").run(guest.kind, guest.id);
  db.prepare("UPDATE customization_previews SET owner_kind=?,owner_id=? WHERE draft_id='draft'").run(guest.kind, guest.id);
  const selection = await context.customizationContext("product", "variant-36");
  const result = reuse.reuseDraftForVariant(owner, [owner, guest], selection, "draft");
  assert.ok(previews.previewForDraftRevision(owner, result.id, result.revision));
  assert.equal(previews.previewForDraftRevision(guest, result.id, result.revision), null);
});

test("one SDK preview collection saves every angle atomically and checks the current model only once", async t => {
  const { previews, state, db } = fixture(t);
  const result = await previews.saveCustomizationPreviewViews(owner, "draft", 3, [
    { viewId: "front", bytes: png(), mimeType: "image/png" }, { viewId: "back", bytes: png(), mimeType: "image/png" },
  ]);
  assert.equal(result.previewUrl, "/api/store/customizations/draft/preview?revision=3");
  assert.deepEqual(result.views.map(item => item.viewId), ["front", "back"]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_view_versions").get().n, 2);
  assert.equal(state.requests.length, 2);
  const different = png(); different[40] = 1;
  db.exec("DELETE FROM customization_preview_view_versions WHERE view_id='front'; DELETE FROM customization_previews");
  await assert.rejects(previews.saveCustomizationPreviewViews(owner, "draft", 3, [
    { viewId: "front", bytes: png(), mimeType: "image/png" }, { viewId: "back", bytes: different, mimeType: "image/png" },
  ]), error => error.status === 409);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_preview_view_versions WHERE view_id='front'").get().n, 0);
  assert.equal(previews.previewForDraftRevision(owner, "draft", 3), null);
});

test("complex editable draft saves full vectors while stale revisions and foreign owners remain rejected", async t => {
  const { drafts, db } = fixture(t);
  const objects = Array.from({ length: 7821 }, (_, n) => ({ type: "path", path: [["M", n / 17, .781237981], ["L", n, 75]], fill: "#26b600" }));
  const data = { placement: { objects: [{ type: "group", objects, scaleX: .14378921, angle: 187.2 }] } };
  assert.ok(Buffer.byteLength(JSON.stringify(data)) > 512000);
  const result = await drafts.saveDraft(owner, "draft", 3, "variant", data, { placement: "#abcdef" }, 1);
  assert.equal(result.revision, 4); assert.deepEqual(result.designReference.design_data, data);
  assert.deepEqual(JSON.parse(db.prepare("SELECT design_reference_json FROM customization_drafts WHERE id='draft'").get().design_reference_json).design_data, data);
  await assert.rejects(drafts.saveDraft(owner, "draft", 3, "variant", data, {}, 1), error => error.status === 409);
  await assert.rejects(drafts.saveDraft({ kind: "customer", id: "other" }, "draft", 4, "variant", data, {}, 1), error => error.status === 404);
});


test("default print material is independent of the store SKU and user design background", t => {
  const f = fixture(t);
  f.state.manifest.flags = { defaultPrintColor: "#ffffff" };
  f.state.manifest.placements[0].maskAssetId = "mask";
  f.state.manifest.assetFiles.mask = { fileName: "mask.png" };
  f.state.manifest.views[0].layers.push({ id: "print", role: "printable", placementId: "placement", assetId: "mask",
    frame: {x:0,y:0,width:100,height:100}, blendMode: "multiply", opacity: .5, warp: {opacity: .25} });
  f.state.product.variants[0].colorHex = "#000000";
  const original = structuredClone(f.state.manifest);
  const context = {product:f.state.product,variant:f.state.product.variants[0],manifest:f.state.manifest};
  const plate = f.context.customizationBasePlate(context);
  assert.equal(plate.defaultPrintColor, "#FFFFFF");
  assert.equal(plate.areas[0].defaultPrintColor, "#FFFFFF");
  const printable = plate.renders[0].render_areas.find(area => area.design === 1);
  assert.equal(printable.defaultPrintColor, "#FFFFFF");
  assert.equal(printable.texture_transform.blendMode, "multiply");
  assert.equal(printable.texture_transform.opacity, .5, "material groups use the same layer opacity as Mockup and Render, once");
  assert.equal(plate.renders[0].render_areas.find(area => area.design === 0).defaultPrintColor, undefined);
  assert.equal(printable.color, undefined, "material metadata must not overwrite the user's background color");
  assert.deepEqual(f.state.manifest, original);
  f.state.manifest.views[0].defaultPrintColor = null;
  assert.equal(f.context.customizationBasePlate(context).renders[0].defaultPrintColor, null);
  assert.equal(f.context.customizationBasePlate(context).renders[0].render_areas.find(area => area.design === 1).texture_transform.opacity, .25, "explicitly disabled material preserves legacy opacity mapping");
  assert.equal(f.context.customizationBasePlate(context).renders[0].render_areas.find(area => area.design === 1).defaultPrintColor, null);
});

test("legacy and invalid material metadata leave SDK BasePlate unchanged", t => {
  const f = fixture(t);
  const context = {product:f.state.product,variant:f.state.product.variants[0],manifest:f.state.manifest};
  assert.equal(f.context.customizationBasePlate(context).defaultPrintColor, undefined);
  f.state.manifest.flags = {defaultPrintColor:"white"};
  assert.equal(f.context.customizationBasePlate(context).defaultPrintColor, undefined);
});
