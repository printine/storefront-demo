import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Module, createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const digest = value => createHash("sha256").update(value).digest("hex");
const token = "gst_11111111-1111-4111-8111-111111111111";
const idempotencyKey = "idem_22222222-2222-4222-8222-222222222222";

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("db/schema.sql", "utf8"));
  sqlite.exec("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('customer','alex','hu','buyer@example.test',1,1)");
  t.after(() => sqlite.close());
  const input = { cart: [{ productId: "shoe", variantId: "35", quantity: 1 }], quoteId: "quote", email: "buyer@example.test", address: { country: "US" }, idempotencyKey, accessToken: token };
  const design = { design_data: { front: { objects: Array.from({ length: 30000 }, (_, index) => ({ type: "path", path: [["M", index * .12345678, .87654321], ["C", 1, 2, 3, 4, 5, 6]], fill: "#aabbcc" })) } } };
  const items = [
    { title: "跑鞋JIT专线", variant: "35", quantity: 1, unitPrice: 71, previewLabel: "Full Custom", personalizationMode: "full_custom", snapshot: { Size: "35" },
      designSnapshot: { productId: "shoe", variantId: "store-35", sku: "STORE-SHOE", currency: "USD", sourceVariantId: "remote-35", draftId: "draft-shoe", revision: 3, modelId: "model-shoe", modelVersion: 6, appId: "app", environment: "development", designReference: design } },
    { title: "Flat brim hip hop hat", variant: "ONESIZE", quantity: 2, unitPrice: 28, previewLabel: "Full Custom", personalizationMode: "full_custom",
      designSnapshot: { productId: "hat", variantId: "store-hat", sku: "STORE-HAT", currency: "USD", sourceVariantId: "remote-hat", draftId: "draft-hat", revision: 7, modelId: "model-hat", modelVersion: 2, appId: "app", environment: "development", designReference: design } },
    { title: "A regular bag", variant: "Natural", quantity: 1, unitPrice: 20, previewLabel: "Manual product", previewUrl: "/bag.webp" },
  ];
  const encoded = Buffer.from(JSON.stringify(items));
  assert.ok(encoded.length > 4 * 1024 * 1024);
  const state = { reads: 0, requests: [] };
  const db = {
    prepare(query) {
      if (/\bFROM\s+demo_orders\b/i.test(query) && /\bSELECT\s+\*|\bitems_json\b/i.test(query)) throw Error("Order display and prices must not hydrate the private design document.");
      return sqlite.prepare(query);
    },
    exec: query => sqlite.exec(query),
    textChunks: function* (query, orderId) {
      assert.equal(query, "SELECT items_json FROM demo_orders WHERE id=?");
      assert.equal(orderId, "order");
      state.reads++;
      for (let offset = 0; offset < encoded.length; offset += 131072) yield encoded.subarray(offset, offset + 131072);
    },
  };
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const unexpected = () => { throw Error("This existing order must not be recreated or rendered."); };
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (id.startsWith("@/")) return load(resolve("lib", id.slice(6) + ".ts"));
      if (!id.startsWith(".")) return require(id);
      const path = resolve(dirname(file), id + ".ts");
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db, allocateFulfillmentOrders: unexpected };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError, printineRequest: async (path, init) => { state.requests.push({ path, init }); return Response.json({}); } };
      if (path === resolve("lib/server/customization-previews.ts")) return { previewBytesForDraftRevision: unexpected };
      if (path === resolve("lib/server/customer-cart.ts")) return { customerCart: unexpected };
      if (path === resolve("lib/server/printine-fulfillment.ts")) return { stageFulfillment: unexpected };
      if (path === resolve("lib/server/shipping.ts")) return { parseCart: unexpected, parseDestination: unexpected, validateShippingQuote: unexpected };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  const fingerprint = load(resolve("lib/server/order-idempotency.ts")).checkoutRequestFingerprint(input);
  sqlite.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,request_fingerprint,customer_id,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('order','PORDER123456',?,?,?,'customer','buyer@example.test',?,'must-not-parse',14700,1200,15900,'Standard',1791612000)`)
    .run(digest(token), idempotencyKey, fingerprint, JSON.stringify({ firstName: "alex", lastName: "hu", country: "United States", address1: "Street", city: "City", postal: "23462" }));
  sqlite.exec(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES('pod','order','pod','printine','app','development','ORDER-P1',1);
    INSERT INTO demo_fulfillment_order_lines VALUES('pod',0,1),('pod',1,2);
    INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,created_at) VALUES('store','order','store','store',1);
    INSERT INTO demo_fulfillment_order_lines VALUES('store',2,1);
    INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,state,printine_order_id,remote_status,receipt_json,created_at,updated_at)
      VALUES('request','order','pod','app','development','request-key','{}','accepted','remote-order','production','{}',1,1)`);
  load(resolve("lib/server/frozen-order-documents.ts")).saveFrozenOrderItemsMetadata(db,"order",items);
  return { sqlite, db, state, items, input, orders: load(resolve("lib/server/demo-orders.ts")), prices: load(resolve("lib/server/order-prices.ts")) };
}

test("admin and buyer order reads retain public item details while skipping private design geometry", t => {
  const { orders, state, items } = fixture(t);
  const expected = items.map(({ designSnapshot, ...item }, index) => ({ ...item, imageUrl: null,
    ...(designSnapshot ? { productId: designSnapshot.productId, variantId: designSnapshot.variantId,
      previewUrl: `/api/store/orders/PORDER123456/items/${index}/preview` } : {}) }));
  const reads = [orders.getDemoOrderForAdmin("order"), orders.listDemoOrders()[0], orders.getDemoOrderForGuest("PORDER123456", token), orders.getDemoOrderForCustomer("PORDER123456", "customer"), orders.listDemoOrdersForCustomer("customer")[0]];
  for (const order of reads) {
    assert.deepEqual(order.items, expected);
    assert.equal(order.status, "In production");
    assert.equal(order.fulfillmentStatus, "in_progress");
    assert.equal(order.subtotal, 147); assert.equal(order.shipping, 12); assert.equal(order.total, 159);
    assert.deepEqual(order.fulfillments.find(group => group.provider === "printine").items, [{ index: 0, quantity: 1 }, { index: 1, quantity: 2 }]);
    assert.equal(JSON.stringify(order).includes("designReference"), false);
  }
  assert.equal(state.reads, 0, "admin and buyer reads only open the prepared metadata projection");
  assert.equal(orders.getDemoOrderForGuest("PORDER123456", "gst_33333333-3333-4333-8333-333333333333"), null);
  assert.equal(orders.getDemoOrderForCustomer("PORDER123456", "another-customer"), null);
  assert.deepEqual(orders.listDemoOrdersForCustomer("another-customer"), []);
  assert.equal(orders.getDemoOrderForAdmin("missing"), null);
  assert.equal(state.reads, 0, "unauthorized or missing orders must not open their design data");
});

test("an idempotent checkout replay returns metadata without loading designs or creating another order", t => {
  const { orders, input, sqlite, state } = fixture(t);
  const before = sqlite.prepare("SELECT * FROM demo_orders").get();
  const replay = orders.createDemoOrder(input, "customer");
  assert.equal(replay.order.id, "order"); assert.equal(replay.accessToken, token);
  assert.equal(replay.order.items[1].quantity, 2); assert.equal(state.reads, 0);
  assert.deepEqual(sqlite.prepare("SELECT * FROM demo_orders").get(), before);
  assert.throws(() => orders.createDemoOrder({ ...input, cart: [] }), /different order details/);
  assert.throws(() => orders.createDemoOrder({ ...input, accessToken: "gst_33333333-3333-4333-8333-333333333333" }), /already used/);
  assert.equal(state.reads, 0);
});

function remoteItems() {
  return { id: "remote-order", items: [
    { id: "shoe-line", external_item_id: "0", model_id: "model-shoe", model_version: 6, source_variant_id: "remote-35", pricing: { developer_catalog_price: { amount_minor: 5400, currency: "CNY", observed_at: "2026-10-10T00:00:00Z" } } },
    { id: "hat-line", external_item_id: "1", model_id: "model-hat", model_version: 2, source_variant_id: "remote-hat", pricing: { developer_catalog_price: { amount_minor: 2400, currency: "CNY", observed_at: "2026-10-10T00:00:00Z" } } },
  ] };
}

test("price sync uses frozen retail and exact model/variant metadata without opening any design AST", async t => {
  const { prices, state } = fixture(t);
  await prices.syncOrderItemPrices("order", remoteItems());
  assert.equal(state.reads, 0); assert.equal(state.requests.length, 2);
  assert.deepEqual(state.requests.map(request => JSON.parse(request.init.body).merchant_unit_price), [{ amount_minor: 7100, currency: "USD" }, { amount_minor: 2800, currency: "USD" }]);
  assert.deepEqual(state.requests.map(request => JSON.parse(request.init.body).developer_catalog_price.amount_minor), [5400, 2400]);
  assert.ok(state.requests.every(request => request.init.method === "POST" && request.path.endsWith("/commercial-snapshot")));
});

test("price sync rejects mismatched frozen identities and skips already recorded commercial prices", async t => {
  const { prices, state } = fixture(t);
  for (const change of [{ model_id: "another-model" }, { model_version: 7 }, { source_variant_id: "other-size" }, { external_item_id: "3" }, { external_item_id: "-1" }]) {
    const remote = remoteItems(); remote.items = [{ ...remote.items[0], ...change }];
    await assert.rejects(prices.syncOrderItemPrices("order", remote), /Invalid Printine price line|does not match/);
  }
  const remote = remoteItems();
  for (const item of remote.items) item.pricing.merchant_unit_price = { amount_minor: 1, currency: "USD" };
  await prices.syncOrderItemPrices("order", remote);
  assert.equal(state.requests.length, 0);
});


test("historical custom orders resolve the real product cover using frozen IDs, never preview URLs or title matching", t => {
  const { orders, sqlite, state } = fixture(t);
  sqlite.exec(`INSERT INTO catalog_images(id,mime_type,bytes,created_at) VALUES('shoe-cover','image/png',X'01',1);
    INSERT INTO store_products(id,source_kind,customization_mode,title,slug,status,created_at,updated_at)
      VALUES('shoe','manual','standard','Renamed catalog product','shoe','published',1,1),
      ('unrelated','manual','standard','A regular bag','same-title-as-old-line','published',1,1);
    INSERT INTO store_product_variants(id,product_id,title,sku,price_cents)
      VALUES('shoe-current','shoe','Default','SHOE-CURRENT',7100),('unrelated-var','unrelated','Natural','BAG',2000);
    INSERT INTO store_product_images(product_id,image_id,sort_order) VALUES('shoe','shoe-cover',0),('unrelated','shoe-cover',0);`);
  const result = orders.listDemoOrdersForCustomer('customer')[0];
  assert.equal(result.items[0].productId, 'shoe');
  assert.equal(result.items[0].imageUrl, '/api/store/catalog-images/shoe-cover');
  assert.notEqual(result.items[0].imageUrl, result.items[0].previewUrl);
  assert.equal(result.items[1].imageUrl, null, 'deleted product has no replacement image');
  assert.equal(result.items[2].imageUrl, null, 'a matching title does not establish product identity');
  assert.equal(state.reads, 0);
  assert.equal(JSON.stringify(result).includes('designSnapshot'), false);
});

test("a saved product thumbnail remains distinct from the private customized preview", t => {
  const { orders, sqlite } = fixture(t);
  const stored = JSON.parse(sqlite.prepare('SELECT metadata_json FROM demo_order_items_metadata WHERE order_id=?').get('order').metadata_json);
  stored[0].imageUrl = '/api/store/images/frozen-product-cover';
  stored[2].productId = 'removed-product';
  stored[2].variantId = 'removed-variant';
  stored[2].imageUrl = '/api/store/images/regular-cover';
  sqlite.prepare('UPDATE demo_order_items_metadata SET metadata_json=? WHERE order_id=?').run(JSON.stringify(stored), 'order');
  const result = orders.getDemoOrderForCustomer('PORDER123456', 'customer');
  assert.equal(result.items[0].imageUrl, '/api/store/images/frozen-product-cover');
  assert.equal(result.items[0].previewUrl, '/api/store/orders/PORDER123456/items/0/preview');
  assert.equal(result.items[2].imageUrl, '/api/store/images/regular-cover');
  assert.equal(result.items[2].productId, 'removed-product');
  assert.equal(result.items[2].variantId, 'removed-variant');
});
