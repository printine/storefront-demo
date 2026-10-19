import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createModelVersionFixture } from "./helpers/model-version-fixture.mjs";

test("catalog cards read local publications without any Gateway request, even during an upstream outage", t => {
  const f = createModelVersionFixture(t);
  f.state.available = false;
  const products = f.products.publishedStorefrontProducts();
  assert.equal(products.length, 1);
  assert.equal(products[0].title, "Merchant title");
  assert.deepEqual(f.state.requests, []);
});

test("a local single-product preparation candidate uses its canonical slug and respects publication and App isolation", t => {
  const f = createModelVersionFixture(t);
  f.state.available = false;
  assert.equal(f.products.publishedStorefrontProduct("custom-slug").id, "product");
  assert.equal(f.products.publishedStorefrontProduct("product").id, "product");
  f.state.connection = { connected: true, appId: "other", environment: "development" };
  assert.equal(f.products.publishedStorefrontProduct("custom-slug"), null);
  f.state.connection = { connected: true, appId: "app", environment: "development" };
  f.db.exec("UPDATE store_products SET status='draft'");
  assert.equal(f.products.publishedStorefrontProduct("custom-slug"), null);
  assert.deepEqual(f.state.requests, []);
});

test("local catalog reads reflect current merchant prices, titles and publication status immediately", t => {
  const f = createModelVersionFixture(t);
  f.products.publishedStorefrontProducts();
  f.db.exec("UPDATE store_products SET title='New merchant title'; UPDATE store_product_variants SET price_cents=2500");
  const products = f.products.publishedStorefrontProducts();
  assert.equal(products[0].title, "New merchant title");
  assert.equal(products[0].variants[0].priceCents, 2500);
  f.db.exec("UPDATE store_products SET status='draft'");
  assert.deepEqual(f.products.publishedStorefrontProducts(), []);
  assert.deepEqual(f.state.requests, []);
});

test("disconnected or different Apps/environments cannot expose connected product cards; manual products remain local", t => {
  const f = createModelVersionFixture(t);
  f.db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at)
    VALUES('manual','manual','standard','Local item','local-item','published',1,1)`);
  for (const connection of [
    { connected: false }, { connected: true, appId: "other", environment: "development" },
    { connected: true, appId: "app", environment: "live" },
  ]) {
    f.state.connection = connection;
    assert.deepEqual(f.products.publishedStorefrontProducts().map(product => product.id), ["manual"]);
  }
  assert.deepEqual(f.state.requests, []);
});

test("a remote withdrawal still rejects live detail and availability checks while the merchant's local publication stays listed", async t => {
  const f = createModelVersionFixture(t);
  f.state.available = false;
  assert.equal(f.products.publishedStorefrontProducts().length, 1);
  assert.equal(await f.products.availablePublishedProduct("custom-slug"), null);
  assert.deepEqual(await f.products.availablePublishedProducts(), []);
  assert.ok(f.state.requests.length > 0);
});

test("large local catalogs preserve each product's own variants across bounded database batches", t => {
  const f = createModelVersionFixture(t);
  const product = f.db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at)
    VALUES(?,'manual','standard',?,?,'published',1,1)`);
  const variant = f.db.prepare(`INSERT INTO store_product_variants(id,product_id,title,sku,price_cents,status)
    VALUES(?,?,?, ?,1000,'active')`);
  for (let index = 0; index < 161; index++) {
    const id = `local-${index}`;
    product.run(id, id, id); variant.run(`v-${id}`, id, id, `SKU-${id}`);
  }
  const products = f.products.publishedStorefrontProducts();
  assert.equal(products.length, 162);
  for (const item of products.filter(product => product.sourceKind === "manual")) {
    assert.equal(item.variants.length, 1);
    assert.equal(item.variants[0].sku, `SKU-${item.id}`);
  }
  assert.deepEqual(f.state.requests, []);
});

test("a cover reuses its source metadata and retains live withdrawal checks on the next request", async t => {
  const f = createModelVersionFixture(t);
  const route = f.load(resolve("app/api/store/printine-images/[id]/route.ts"));
  const request = () => new Request("https://shop.test/api/store/printine-images/product");
  const params = { params: Promise.resolve({ id: "product" }) };
  const response = await route.GET(request(), params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(f.state.requests.filter(path => path === "/v1/models/model").length, 1);
  assert.equal((await route.GET(new Request(request().url + "?version=999"), params)).status, 404);
  f.state.available = false;
  assert.equal((await route.GET(request(), params)).status, 404);
});
