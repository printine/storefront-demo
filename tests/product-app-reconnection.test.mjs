import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

// Exercise the real product transaction against SQLite, with only the DB handle
// and remote Printine boundary replaced. No running storefront data is touched.
function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("db/schema.sql", "utf8"));
  db.exec("PRAGMA foreign_keys = ON");
  t.after(() => db.close());
  db.prepare(`INSERT INTO store_products (id, source_kind, customization_mode, source_id, source_version, source_model_id,
    source_app_id, source_environment, title, slug, options_json, created_at, updated_at)
    VALUES ('product', 'model', 'full_custom', 'model', 1, 'model', 'old-app', 'development', 'Hat', 'hat', ?, 1, 1)`)
    .run(JSON.stringify([{ name: "Size", values: [{ value: "One" }] }]));
  db.prepare(`INSERT INTO store_product_variants (id, product_id, source_variant_id, title, option_values_json, sku, price_cents, compare_at_cents, status, sort_order)
    VALUES ('variant', 'product', 'remote-variant', 'One', '{"Size":"One"}', 'STORE-HAT', 2000, 2200, 'active', 0)`).run();
  db.prepare(`INSERT INTO customization_drafts (id, owner_kind, owner_id, product_id, variant_id, model_id, model_version, app_id, environment,
    placement_ids_json, design_reference_json, revision, created_at, updated_at)
    VALUES ('draft', 'guest', 'buyer', 'product', 'variant', 'model', 1, 'old-app', 'development', '[]', '{"saved":"original"}', 3, 1, 1)`).run();
  db.prepare(`INSERT INTO demo_orders (id, order_no, access_token_hash, idempotency_key, email, address_json, items_json,
    subtotal_cents, shipping_cents, total_cents, shipping_method, created_at)
    VALUES ('order', 'ORDER-1', 'hash', 'key', 'buyer@example.com', '{}', ?, 2000, 0, 2000, 'standard', 1)`)
    .run(JSON.stringify([{ productId: "product", designSnapshot: { appId: "old-app", environment: "development", draftId: "draft", revision: 3 } }]));
  const state = {
    connection: { connected: true, appId: "new-app", environment: "development" },
    remote: { id: "model", name: "Hat", publishedVersion: 1, variants: [{ id: "remote-variant", optionValues: { Size: "One" } }] },
    work: null,
    paths: [],
    afterRemote: () => {},
  };
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file);
    cache.set(file, mod);
    const require = createRequire(file);
    mod.require = (id) => {
      if (!id.startsWith(".")) return require(id);
      const path = resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/printine.ts")) return {
        PrintineApiError, connectionStatus: () => ({ ...state.connection }),
        printineRequest: async (path) => {
          state.paths.push(path);
          if (path.startsWith("/v1/design-products/") && state.work === null) throw new PrintineApiError("Not available", 404);
          const result = structuredClone(path.startsWith("/v1/design-products/") ? state.work : state.remote);
          state.afterRemote();
          return { json: async () => result };
        },
      };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText, file);
    return mod.exports;
  };
  return { db, state, products: load(resolve("lib/server/products.ts")), details: () => load(resolve("lib/server/model-details.ts")) };
}

test("publishing an unchanged public model reconnects it and preserves merchant data and frozen history", async (t) => {
  const { db, products } = fixture(t);
  const before = products.getProduct("product");
  const draft = db.prepare("SELECT * FROM customization_drafts").get();
  const order = db.prepare("SELECT * FROM demo_orders").get();
  const saved = await products.saveProduct("product", { status: "published", description: "New shop description" });
  assert.equal(saved.sourceAppId, "new-app");
  assert.equal(saved.status, "published");
  assert.equal(saved.description, "New shop description");
  assert.deepEqual(saved.variants, before.variants);
  assert.deepEqual(saved.options, before.options);
  assert.deepEqual(db.prepare("SELECT * FROM customization_drafts").get(), draft);
  assert.deepEqual(db.prepare("SELECT * FROM demo_orders").get(), order);
});

test("draft saves preserve source identity and models can be inspected through the new App", async (t) => {
  const { products, details } = fixture(t);
  assert.equal((await products.saveProduct("product", { title: "Edited Hat" })).sourceAppId, "old-app");
  assert.equal((await details().getModelDetails("product")).modelId, "model");
});

for (const [name, change, message] of [
  ["missing bound snapshot after a new publication", (state) => { state.remote.publishedVersion = 2; }, /bound Model snapshot/],
  ["different variant ID", (state) => { state.remote.variants[0].id = "different"; }, /Model variants changed/],
  ["changed option mapping", (state) => { state.remote.variants[0].optionValues.Size = "Large"; }, /Model variants changed/],
  ["added remote variant", (state) => { state.remote.variants.push({ id: "extra" }); }, /Model variants changed/],
  ["missing remote variant", (state) => { state.remote.variants = []; }, /Model variants changed/],
  ["different environment", (state) => { state.connection.environment = "live"; }, /original Printine environment/],
  ["disconnected App", (state) => { state.connection.connected = false; }, /Connect a Printine App key/],
]) {
  test(`publishing rejects ${name} without changing the product`, async (t) => {
    const { products, state } = fixture(t);
    const before = products.getProduct("product");
    change(state);
    await assert.rejects(products.saveProduct("product", { status: "published", title: "Should not save" }), message);
    assert.deepEqual(products.getProduct("product"), before);
  });
}

test("an App-owned design work cannot be rebound to another App", async (t) => {
  const { db, products } = fixture(t);
  db.exec("DROP TRIGGER store_products_source_kind_immutable; UPDATE store_products SET source_kind='design_product', customization_mode='ready_to_buy'");
  await assert.rejects(products.saveProduct("product", { status: "published" }), /original Printine App.*design work/);
  assert.equal(products.getProduct("product").sourceAppId, "old-app");
});

test("a model already imported for the new App cannot be rebound over that listing", async (t) => {
  const { db, products } = fixture(t);
  db.exec(`INSERT INTO store_products (id, source_kind, customization_mode, source_id, source_version, source_app_id, source_environment, title, slug, created_at, updated_at)
    VALUES ('duplicate', 'model', 'full_custom', 'model', 1, 'new-app', 'development', 'Existing Hat', 'existing-hat', 1, 1)`);
  await assert.rejects(products.saveProduct("product", { status: "published" }), /already imported/);
  assert.equal(products.getProduct("product").sourceAppId, "old-app");
});

test("changing the connected App during validation aborts the transaction", async (t) => {
  const { products, state } = fixture(t);
  state.afterRemote = () => { state.connection.appId = "third-app"; };
  await assert.rejects(products.saveProduct("product", { status: "published" }), /changed while saving/);
  assert.equal(products.getProduct("product").sourceAppId, "old-app");
});

test("a later save failure rolls back source reconnection too", async (t) => {
  const { db, products } = fixture(t);
  db.exec("CREATE TRIGGER fail_product_update BEFORE UPDATE OF title ON store_products BEGIN SELECT RAISE(ABORT, 'Simulated save failure'); END");
  await assert.rejects(products.saveProduct("product", { status: "published" }), /Simulated save failure/);
  assert.equal(products.getProduct("product").sourceAppId, "old-app");
  assert.equal(products.getProduct("product").status, "draft");
});

test("source identity cannot be supplied by the client", async (t) => {
  const { products } = fixture(t);
  await assert.rejects(products.saveProduct("product", { sourceAppId: "new-app" }), /source and mode cannot be changed/);
});

function designFixture(t) {
  const result = fixture(t);
  result.db.exec(`DROP TRIGGER store_products_source_kind_immutable;
    UPDATE store_products SET source_kind='design_product', customization_mode='easy_customize', source_id='work', source_version=2, options_json='[]';
    UPDATE store_product_variants SET source_variant_id=NULL, title='Default', option_values_json='{}'`);
  result.state.connection.appId = "old-app";
  result.state.work = { id: "work", title: "Designed umbrella", modelId: "model", revision: 2, mode: "easy_customize" };
  result.state.remote = {
    id: "model", name: "Umbrella", publishedVersion: 5,
    specs: [{ name: "Size", values: ["ONESIZE"] }], material: "Polyester", productionProcess: "Transfer print",
    productionDaysMin: 5, productionDaysMax: 7,
    variants: [{ id: "model-variant", name: "ONESIZE", optionValues: { Size: "ONESIZE" }, salePrice: 54.62, saleCurrency: "CNY", costPrice: 18,
      packaging: { lengthCm: 32, widthCm: 8, heightCm: 8, weightGrams: 370, volumeCm3: 2048 } }],
  };
  return result;
}

test("design works read current associated model references without manufacturing variant or version bindings", async (t) => {
  const { db, state, products, details } = designFixture(t);
  const before = products.getProduct("product");
  const order = db.prepare("SELECT * FROM demo_orders").get();
  const source = await details().getModelDetails("product");
  assert.equal(source.scope, "design_model_reference");
  assert.equal(source.modelId, "model");
  assert.equal(source.modelName, "Umbrella");
  assert.equal(source.publishedVersion, 5); // Work revision 2 is independent from current model version 5.
  assert.ok(Number.isFinite(Date.parse(source.fetchedAt)));
  assert.deepEqual(source.specs, state.remote.specs);
  assert.equal(source.variants[0].salePrice, 54.62);
  assert.equal(source.variants[0].saleCurrency, "CNY");
  assert.deepEqual(source.variants[0].packaging, state.remote.variants[0].packaging);
  assert.equal("costPrice" in source.variants[0], false);
  assert.deepEqual(state.paths, ["/v1/design-products/work", "/v1/models/model"]);
  assert.deepEqual(products.getProduct("product"), before);
  assert.deepEqual(db.prepare("SELECT * FROM demo_orders").get(), order);
});

for (const [name, change, message, paths] of [
  ["different App", s => { s.connection.appId = "other"; }, /original Printine App/, []],
  ["wrong environment", s => { s.connection.environment = "live"; }, /original environment/, []],
  ["new work revision", s => { s.work.revision = 3; }, /Design work changed/, ["/v1/design-products/work"]],
  ["different work model", s => { s.work.modelId = "other"; }, /Design work changed/, ["/v1/design-products/work"]],
  ["different work mode", s => { s.work.mode = "ready_to_buy"; }, /Design work changed/, ["/v1/design-products/work"]],
  ["different work ID", s => { s.work.id = "other"; }, /Design work changed/, ["/v1/design-products/work"]],
  ["wrong returned model", s => { s.remote.id = "other"; }, /unavailable/, ["/v1/design-products/work", "/v1/models/model"]],
]) {
  test(`design references reject ${name} before returning unrelated cost or packaging`, async t => {
    const { state, products, details } = designFixture(t);
    const before = products.getProduct("product");
    change(state);
    await assert.rejects(details().getModelDetails("product"), message);
    assert.deepEqual(state.paths, paths);
    assert.deepEqual(products.getProduct("product"), before);
  });
}

test("missing public source prices remain unknown and private costs cannot fill the gap", async t => {
  const { state, details } = designFixture(t);
  state.remote.variants[0].salePrice = null;
  state.remote.variants[0].packaging = null;
  const source = await details().getModelDetails("product");
  assert.equal(source.variants[0].salePrice, null);
  assert.equal(source.variants[0].packaging, null);
  assert.equal("costPrice" in source.variants[0], false);
});

test("saving a design's store packaging and production estimate preserves source identity, retail prices and frozen history", async t => {
  const { db, products, details } = designFixture(t);
  const before = products.getProduct("product"), source = await details().getModelDetails("product");
  const order = db.prepare("SELECT * FROM demo_orders").get();
  const draft = db.prepare("SELECT * FROM customization_drafts").get();
  const presentation = {
    sourceReference: { kind: source.scope, modelId: source.modelId, publishedVersion: source.publishedVersion, fetchedAt: source.fetchedAt },
    sizeChart: [{ variantId: "variant", ...source.variants[0].packaging }], productionDaysMin: 5, productionDaysMax: 7,
  };
  const saved = await products.saveProduct("product", { modelPresentation: presentation, productAttributes: [{ code: "material", label: "Material", value: "Polyester" }] });
  assert.deepEqual(saved.modelPresentation, presentation);
  assert.deepEqual(saved.productAttributes, [{ code: "material", label: "Material", value: "Polyester" }]);
  for (const key of ["sourceId", "sourceVersion", "sourceModelId", "sourceAppId", "sourceEnvironment"]) assert.equal(saved[key], before[key]);
  assert.deepEqual(saved.variants, before.variants);
  assert.equal(saved.variants[0].sourceVariantId, null);
  assert.deepEqual(db.prepare("SELECT * FROM demo_orders").get(), order);
  assert.deepEqual(db.prepare("SELECT * FROM customization_drafts").get(), draft);
});

test("design packaging must match store variants and valid production estimates", async t => {
  const { products } = designFixture(t);
  const row = { variantId: "model-variant", lengthCm: 32, widthCm: 8, heightCm: 8, weightGrams: 370, volumeCm3: 2048 };
  await assert.rejects(products.saveProduct("product", { modelPresentation: { sizeChart: [row] } }), /current product variants/);
  row.variantId = "variant";
  await assert.rejects(products.saveProduct("product", { modelPresentation: { sizeChart: [row], productionDaysMin: 8, productionDaysMax: 5 } }), /cannot exceed/);
  row.weightGrams = -1;
  await assert.rejects(products.saveProduct("product", { modelPresentation: { sizeChart: [row] } }), /out of range/);
  assert.equal(products.getProduct("product").modelPresentation, null);
});

test("refreshing an approved work clears measurements tied to its replaced local SKU", async t => {
  const { products } = designFixture(t);
  await products.saveProduct("product", { modelPresentation: { sizeChart: [{ variantId: "variant", lengthCm: 32, widthCm: 8, heightCm: 8, weightGrams: 370, volumeCm3: 2048 }] } });
  const refreshed = await products.refreshDesign("product");
  assert.equal(refreshed.modelPresentation, null);
  assert.notEqual(refreshed.variants[0].id, "variant");
  assert.equal(refreshed.variants[0].sourceVariantId, null);
});


test("designed product notifications refresh current frozen variants without resetting matching merchant prices or reviving a withdrawn listing", async t => {
  const { db, state, products } = designFixture(t);
  const event = { productId: "work", appId: "old-app", environment: "development" };
  db.exec("UPDATE store_products SET status='published'; UPDATE store_product_variants SET source_variant_id='model-variant';");
  const order = db.prepare("SELECT * FROM demo_orders").get();
  state.work = { ...state.work, revision: 3, modelVersion: 4, description: "Approved revision",
    orderEligibility: { eligible: true }, model: { id: "model", frozenVersion: 4, variants: [
      { id: "model-variant", name: "ONESIZE", optionValues: { Size: "ONESIZE" } },
      { id: "large", name: "Large", optionValues: { Size: "Large" } },
    ] } };
  await products.syncDesignedProduct({ ...event, appId: "unrelated-app" });
  assert.equal(products.getProduct("product").sourceVersion, 2);
  await products.syncDesignedProduct(event);
  const synced = products.getProduct("product");
  assert.equal(synced.sourceVersion, 3);
  assert.equal(synced.status, "published");
  assert.equal(synced.variants[0].id, "variant");
  assert.equal(synced.variants[0].priceCents, 2000);
  assert.equal(synced.variants[1].status, "draft");
  const approved = state.work;
  state.work = null;
  await products.syncDesignedProduct(event);
  assert.equal(products.getProduct("product").status, "draft");
  state.work = approved;
  await products.syncDesignedProduct(event);
  assert.equal(products.getProduct("product").status, "draft");
  assert.deepEqual(db.prepare("SELECT * FROM demo_orders").get(), order);
});
