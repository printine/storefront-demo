import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("db/schema.sql", "utf8"));
  sqlite.exec("PRAGMA foreign_keys=ON");
  t.after(() => sqlite.close());
  const state = { scans: 0, queries: [], failScan: false };
  const db = {
    prepare(sql) {
      if (/\bSELECT\b.*\bitems_json\b/is.test(sql)) throw Error("Order reads must not hydrate private design documents.");
      const statement = sqlite.prepare(sql);
      return Object.fromEntries(["all", "get", "run"].map(method => [method, (...args) => {
        state.queries.push({ sql, bindings: args.length });
        return statement[method](...args);
      }]));
    },
    exec: sql => sqlite.exec(sql),
    get isTransaction() { return sqlite.isTransaction; },
    *textChunks(sql, id) {
      state.scans++;
      if (state.failScan) throw Error("Synthetic interrupted legacy stream");
      const row = sqlite.prepare(sql).get(id);
      if (!row) throw Error("Stored document not found");
      const bytes = Buffer.from(row.items_json);
      for (let offset = 0; offset < bytes.length; offset += 131072) yield bytes.subarray(offset, offset + 131072);
    },
  };
  const cache = new Map();
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2) + ".ts") : resolve(dirname(file), id + ".ts");
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db, allocateFulfillmentOrders: () => { throw Error("Unexpected checkout"); } };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError, printineRequest: () => { throw Error("Order browsing must never call Printine"); } };
      return load(path);
    };
    const source = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    mod._compile(source + (file === resolve("lib/server/db.ts") ? "\nexports.initializeForTest=initialize;" : ""), file);
    return mod.exports;
  }
  const metadata = load(resolve("lib/server/frozen-order-documents.ts"));
  function order(id, items = [{ title: "Order item", variant: "One", quantity: 1, unitPrice: 10 }], projected = false) {
    sqlite.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
      VALUES(?,?,?,?,?, ?,?,1000,0,1000,'Standard',1)`).run(id, `PPERF${id.toUpperCase().padStart(8, "0")}`, "hash", "key-" + id, "test@example.test",
      JSON.stringify({ firstName: "Test", lastName: "Customer", country: "US" }), JSON.stringify(items));
    if (projected) metadata.saveFrozenOrderItemsMetadata(db, id, items);
  }
  function group(orderId, index, spec) {
    const id = `${orderId}-group-${index}`, provider = spec.provider ?? "printine";
    sqlite.prepare(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,fulfillment_status,delivered_at,created_at)
      VALUES(?,?,?,?,?,'development',?,?,1)`).run(id, orderId, id, provider, provider === "printine" ? id : null,
      provider === "store" && spec.status !== "delivered" ? spec.status : "unfulfilled", spec.status === "delivered" && provider === "store" ? 1 : null);
    sqlite.prepare("INSERT INTO demo_fulfillment_order_lines VALUES(?,0,1)").run(id);
    if (provider === "printine") sqlite.prepare(`INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,state,printine_order_id,remote_status,receipt_json,created_at,updated_at)
      VALUES(?,?,?,?,'development',?,'{}','accepted',?,?,?,1,1)`).run("request-" + id, orderId, id, id, "request-key-" + id,
      spec.submitted === false ? null : "remote-" + id, spec.status, JSON.stringify(spec.receipt ?? {}));
    return id;
  }
  return { sqlite, db, state, load, order, group, metadata, orders: load(resolve("lib/server/demo-orders.ts")), bulk: load(resolve("lib/server/order-bulk.ts")), fulfillment: load(resolve("lib/server/fulfillment-orders.ts")) };
}

test("a legacy multi-megabyte design is streamed once into a persistent projection, without changing its frozen bytes", t => {
  const f = fixture(t);
  const item = { title: "Frozen shoes", variant: "35", quantity: 1, unitPrice: 71,
    designSnapshot: { appId: "app", environment: "development", modelId: "shoe", modelVersion: 2,
      designReference: { design_data: { front: { objects: Array.from({ length: 50000 }, (_, index) => ({ type: "path", path: [["M", index / 7, index], ["C", 1, 2, 3, 4, 5, 6]], fill: "#aabbcc" })) } } } } };
  f.order("one", [item]);
  const original = f.sqlite.prepare("SELECT items_json FROM demo_orders WHERE id='one'").get().items_json;
  assert.ok(Buffer.byteLength(original) > 4 * 1024 * 1024);
  f.metadata.backfillOrderItemsMetadata(f.db);
  assert.equal(f.state.scans,1);
  f.state.failScan=true;
  const first = f.orders.getDemoOrderForAdmin("one");
  assert.equal(f.state.scans, 1);
  assert.equal(first.items[0].title, "Frozen shoes");
  assert.equal(JSON.stringify(first).includes("designReference"), false);
  assert.equal(JSON.stringify(first).includes("designSnapshot"), false);
  assert.deepEqual(f.orders.listDemoOrders(), [first]);
  assert.equal(f.state.scans, 1);
  const projected = f.sqlite.prepare("SELECT metadata_json FROM demo_order_items_metadata WHERE order_id='one'").get().metadata_json;
  assert.ok(Buffer.byteLength(projected) < 1000);
  assert.equal(JSON.parse(projected)[0].designSnapshot.modelVersion, 2);
  f.state.failScan = true;
  assert.deepEqual(f.metadata.frozenOrderItemsMetadata("one"), JSON.parse(projected));
  assert.equal(f.sqlite.prepare("SELECT items_json FROM demo_orders WHERE id='one'").get().items_json, original);
});

test("new checkout projections omit private geometry before serialization and enforce the metadata bound", t => {
  const f = fixture(t); f.order("new");
  const item = { title: "Saved item", quantity: 1, unitPrice: 10, designSnapshot: { appId: "frozen-app", modelVersion: 5,
    designReference: { get geometry() { throw Error("Private geometry must never be serialized for metadata"); } } } };
  f.metadata.saveFrozenOrderItemsMetadata(f.db, "new", [item]);
  f.state.failScan = true;
  const order = f.orders.getDemoOrderForAdmin("new");
  assert.equal(order.items[0].title, "Saved item");
  assert.equal(f.state.scans, 0);
  assert.equal(JSON.stringify(order).includes("designSnapshot"), false);
  f.order("large");
  assert.throws(() => f.metadata.saveFrozenOrderItemsMetadata(f.db, "large", [{ title: "x".repeat(1024 * 1024) }]), /too large/);
  assert.equal(f.sqlite.prepare("SELECT 1 FROM demo_order_items_metadata WHERE order_id='large'").get(), undefined);
});

test("an interrupted legacy scan cannot persist partial metadata and the next read retries", t => {
  const f = fixture(t); f.order("retry");
  f.state.failScan = true;
  assert.throws(() => f.metadata.frozenOrderItemsMetadata("retry"), /interrupted/);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_items_metadata").get().n, 0);
  f.state.failScan = false;
  assert.equal(f.metadata.frozenOrderItemsMetadata("retry")[0].title, "Order item");
  assert.equal(f.state.scans, 2);
});

test("an 80-order list uses bounded batch reads, keeps all rows for filtering and CSV, and summary does not read line items", t => {
  const f = fixture(t);
  for (let index = 0; index < 80; index++) {
    const id = "bulk" + index; f.order(id, undefined, true); f.group(id, 0, { provider: "store", status: "unfulfilled" });
  }
  f.state.queries = []; f.state.failScan = true;
  const orders = f.bulk.listDemoOrdersForAdmin();
  assert.equal(orders.length, 80);
  assert.equal(f.state.queries.length, 9);
  assert.ok(f.state.queries.every(query => query.bindings <= 80));
  assert.equal(f.state.scans, 0);
  f.state.queries = [];
  assert.equal(f.fulfillment.countUnfulfilledOrders(f.db), 80);
  assert.equal(f.state.queries.length, 2);
  assert.ok(f.state.queries.every(query => !/demo_fulfillment_order_lines|metadata_json|items_json/.test(query.sql)));
});

const funding = (status, mode = "manual") => ({ simulation: true, mode, status, review_required: false, currency: "CNY", required_minor: 100,
  reserved_minor: 0, captured_minor: status === "captured" ? 100 : 0, refunded_minor: 0, version: 1 });
const partial = { status: "partially_shipped", total_quantity: 2, shipped_quantity: 1, delivered_quantity: 0, remaining_quantity: 1, shipment_count: 1 };

test("batch and single reads preserve fulfillment priorities and manual-payment waiting states", t => {
  const f = fixture(t);
  const cases = [
    [[], "unfulfilled"],
    [[{ status: "cancelled" }], "cancelled"],
    [[{ status: "cancelled" }, { provider: "store", status: "unfulfilled" }], "unfulfilled"],
    [[{ status: "delivered" }, { provider: "store", status: "fulfilled" }], "fulfilled"],
    [[{ status: "delivered" }], "delivered"],
    [[{ status: "shipped" }, { provider: "store", status: "on_hold" }], "on_hold"],
    [[{ status: "shipped" }, { provider: "store", status: "unfulfilled" }], "partially_fulfilled"],
    [[{ status: "production", receipt: { shipping_summary: partial } }], "partially_fulfilled"],
    [[{ status: "exception", receipt: { shipping_summary: partial } }], "on_hold"],
    ...["awaiting_quote", "awaiting_payment", "awaiting_funds", "reserved"].map(status => [[{ status: "created", receipt: { funding: funding(status) } }], "unfulfilled"]),
    [[{ status: "created", receipt: { funding: funding("captured") } }], "in_progress"],
    [[{ status: "created", receipt: { funding: funding("reserved", "automatic") } }], "in_progress"],
    [[{ status: "production", receipt: { funding: funding("awaiting_payment") } }], "in_progress"],
  ];
  cases.forEach(([groups], index) => { const id = "case" + index; f.order(id, undefined, true); groups.forEach((group, groupIndex) => f.group(id, groupIndex, group)); });
  const orders = f.bulk.listDemoOrdersForAdmin();
  cases.forEach(([groups, expected], index) => {
    const id = "case" + index, order = orders.find(order => order.id === id);
    assert.equal(order.fulfillmentStatus, expected, id);
    assert.equal(f.fulfillment.overallFulfillmentStatus(f.fulfillment.listFulfillmentOrders(id, f.db)), expected, id);
    const podCount = groups.filter(group => group.provider !== "store").length;
    assert.equal(order.printineFunding.length, podCount);
    assert.ok(order.printineFunding.every(entry => entry.submitted));
  });
  assert.equal(f.fulfillment.countUnfulfilledOrders(f.db), cases.filter(([, expected]) => expected === "unfulfilled").length);
  const manual = f.fulfillment.listFulfillmentOrders("case9", f.db)[0];
  assert.equal(manual.funding.mode, "manual");
});

test("preview recovery is a one-time streaming migration and fulfillment request joins gain an index", t => {
  const f = fixture(t), bytes = Buffer.from([137, 80, 78, 71]);
  f.order("legacy", [{ title: "Legacy", quantity: 1, unitPrice: 10, designSnapshot: { draftId: "old-draft", revision: 2, appId: "app", environment: "development", designReference: { text: "frozen" } } }]);
  f.sqlite.prepare(`INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at)
    VALUES('old-draft',2,'guest','buyer','product','variant','image/png',?,1)`).run(bytes);
  const databaseModule = f.load(resolve("lib/server/db.ts"));
  databaseModule.initializeForTest(f.db);
  assert.deepEqual(Buffer.from(f.sqlite.prepare("SELECT bytes FROM demo_order_item_previews WHERE order_id='legacy'").get().bytes), bytes);
  assert.equal(f.sqlite.prepare("SELECT value FROM catalog_meta WHERE key='order_previews_v1'").get().value, "1");
  assert.equal(f.state.scans, 1);
  f.state.failScan = true; f.state.queries = [];
  databaseModule.initializeForTest(f.db);
  assert.equal(f.state.scans, 1, "another DO instance must not reopen frozen documents");
  assert.ok(!f.state.queries.some(query => /FROM customization_previews|INSERT OR IGNORE INTO demo_order_item_previews/.test(query.sql)));
  const plan = f.sqlite.prepare(`EXPLAIN QUERY PLAN SELECT f.id,r.remote_status FROM demo_fulfillment_orders f
    LEFT JOIN printine_order_requests r ON r.fulfillment_order_id=f.id WHERE f.order_id=?`).all("legacy");
  assert.ok(plan.some(row => row.detail.includes("printine_order_requests_fulfillment")), JSON.stringify(plan));
});


test("Orders never open private design files when a metadata projection is missing", t => {
  const f=fixture(t);f.order("missing");f.state.failScan=true;
  assert.throws(()=>f.orders.getDemoOrderForAdmin("missing"),/metadata migration/);
  assert.throws(()=>f.orders.listDemoOrders(),/metadata migration/);
  assert.equal(f.state.scans,0);
});
