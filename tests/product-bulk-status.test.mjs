import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { NextRequest } from "next/server.js";
import ts from "typescript";

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const state = { connection: { connected: true, appId: "app", environment: "development" }, models: new Map(), requests: [], active: 0, maxActive: 0, onRead: async () => {}, failure: null };
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const mod = new Module(file); modules.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return require(id);
      const path = id.startsWith("@/") ? resolve(id.slice(2) + ".ts") : resolve(dirname(file), id + ".ts");
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError, connectionStatus: () => ({ ...state.connection }), printineRequest: async path => {
        state.requests.push(path); state.active++; state.maxActive = Math.max(state.maxActive, state.active);
        try {
          await state.onRead(path);
          if (state.failure) throw new PrintineApiError("Printine temporarily unavailable.", state.failure);
          const id = new URL(path, "https://api.test").pathname.split("/").at(-1), model = state.models.get(id);
          if (!model) throw new PrintineApiError("Model withdrawn.", 404);
          return Response.json(model);
        } finally { state.active--; }
      } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  function add(id, { kind = "manual", status = "draft", price = 1200, active = true, appId = "app", modelId = `model-${id}` } = {}) {
    db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,description,slug,status,tags_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,'Keep merchant description',?,?,'["Keep tag"]',1,1)`).run(id, kind, kind === "manual" ? "standard" : "full_custom", kind === "manual" ? null : modelId,
      kind === "manual" ? null : 1, kind === "manual" ? null : modelId, kind === "manual" ? null : appId, kind === "manual" ? null : "development", `Product ${id}`, id, status);
    db.prepare(`INSERT INTO store_product_variants(id,product_id,source_variant_id,title,option_values_json,sku,price_cents,status,sort_order)
      VALUES(?,?,?,'One','{}',?,?,?,0)`).run(`variant-${id}`, id, kind === "manual" ? null : `remote-${id}`, `SKU-${id}`, price, active ? "active" : "draft");
    if (kind !== "manual") state.models.set(modelId, { id: modelId, name: modelId, publishedVersion: 1, variants: [{ id: `remote-${id}`, optionValues: {} }] });
  }
  const products = load(resolve("lib/server/products.ts")), { bulkProductStatus } = load(resolve("lib/server/product-bulk-status.ts"));
  const hash = value => createHash("sha256").update(value).digest("hex");
  for (const role of ["owner", "admin", "staff"]) {
    db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',1,1)").run(role, role, `${role}@example.invalid`, "unused", role);
    db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,1,?)").run(hash(role), role, Math.floor(Date.now() / 1000) + 3600);
  }
  const request = (role, body = {}, headers = {}) => new NextRequest("https://shop.test/api/admin/products/bulk", { method: "POST", headers: {
    ...(role ? { cookie: `printine_admin_session=${role}` } : {}), origin: "https://shop.test", "x-printine-request": "1", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { db, state, add, load, products, bulk: bulkProductStatus, request };
}

test("batch unpublish only changes local status and timestamps, even with invalid SKUs and no Printine connection", async t => {
  const f = fixture(t); f.add("pod", { kind: "model", status: "published", price: null }); f.add("draft");
  f.state.connection.connected = false;
  const before = f.products.getProduct("pod"), variants = f.db.prepare("SELECT * FROM store_product_variants").all();
  const result = await f.bulk(["pod", "draft", "missing"], "draft");
  assert.deepEqual([result.updated, result.unchanged, result.failed], [1, 1, 1]);
  assert.deepEqual(result.items.map(item => item.outcome), ["updated", "unchanged", "failed"]);
  assert.equal(f.state.requests.length, 0);
  assert.deepEqual(f.products.getProduct("pod"), { ...before, status: "draft", updatedAt: result.items[0].updatedAt });
  assert.deepEqual(f.db.prepare("SELECT * FROM store_product_variants").all(), variants);
});

test("bulk publish reports partial success and skips already published products without upstream validation", async t => {
  const f = fixture(t); f.add("valid"); f.add("unpriced", { price: null }); f.add("inactive", { active: false }); f.add("already", { kind: "model", status: "published" });
  const before = f.products.getProduct("valid");
  const result = await f.bulk(["valid", "unpriced", "inactive", "missing", "already"], "published");
  assert.deepEqual([result.updated, result.unchanged, result.failed], [1, 1, 3]);
  assert.match(result.items[1].error, /price for every active SKU/); assert.match(result.items[2].error, /price for every active SKU/);
  assert.equal(f.products.getProduct("unpriced").status, "draft");
  assert.deepEqual(f.products.getProduct("valid"), { ...before, status: "published", updatedAt: result.items[0].updatedAt });
  assert.equal(f.state.requests.length, 0);
  const changes = f.db.prepare("SELECT total_changes() AS n").get().n;
  assert.deepEqual((await f.bulk(["valid", "already"], "published")).items.map(item => item.outcome), ["unchanged", "unchanged"]);
  assert.equal(f.db.prepare("SELECT total_changes() AS n").get().n, changes, "retry must not rewrite unchanged products");
});

test("model publishing preserves merchant data and frozen designs when reconnecting a public model", async t => {
  const f = fixture(t); f.add("pod", { kind: "model", appId: "old-app" });
  f.db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at)
    VALUES('draft','guest','buyer','pod','variant-pod','model-pod',1,'old-app','development','[]','{"saved":"frozen"}',1,1,1)`).run();
  f.db.prepare(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('order','ORDER','hash','key','buyer@example.invalid','{}','[{"frozen":"original"}]',1200,0,1200,'Standard',1)`).run();
  const draft = f.db.prepare("SELECT * FROM customization_drafts").get(), order = f.db.prepare("SELECT * FROM demo_orders").get(), before = f.products.getProduct("pod");
  const result = await f.bulk(["pod"], "published");
  assert.equal(result.updated, 1); assert.equal(f.state.requests.length, 1);
  assert.deepEqual(f.products.getProduct("pod"), { ...before, sourceAppId: "app", status: "published", updatedAt: result.items[0].updatedAt });
  assert.deepEqual(f.db.prepare("SELECT * FROM customization_drafts").get(), draft);
  assert.deepEqual(f.db.prepare("SELECT * FROM demo_orders").get(), order);
});

test("publication detects a price change during upstream validation without overwriting it", async t => {
  const f = fixture(t); f.add("pod", { kind: "model" });
  f.state.onRead = async () => { f.db.prepare("UPDATE store_product_variants SET price_cents=NULL WHERE product_id='pod'").run(); };
  const result = await f.bulk(["pod"], "published");
  assert.equal(result.failed, 1); assert.match(result.items[0].error, /prices or source changed/);
  assert.equal(f.products.getProduct("pod").status, "draft"); assert.equal(f.products.getProduct("pod").variants[0].priceCents, null);
});

test("publication preserves unrelated concurrent title edits and rejects connection changes", async t => {
  const f = fixture(t); f.add("first", { kind: "model" }); f.add("second", { kind: "model" });
  f.state.onRead = async () => { f.db.prepare("UPDATE store_products SET title='Edited concurrently' WHERE id='first'").run(); };
  const first = await f.bulk(["first"], "published");
  assert.equal(first.updated, 1); assert.equal(f.products.getProduct("first").title, "Edited concurrently");
  f.state.onRead = async () => { f.state.connection.appId = "another-app"; };
  const second = await f.bulk(["second"], "published");
  assert.equal(second.failed, 1); assert.match(second.items[0].error, /connection or product source changed/);
  assert.equal(f.products.getProduct("second").status, "draft");
});

test("remote publishing is limited to four concurrent reads and a service failure stops queued Printine requests", async t => {
  const f = fixture(t), ids = Array.from({ length: 12 }, (_, i) => `pod-${i}`); ids.forEach(id => f.add(id, { kind: "model" }));
  f.state.onRead = () => new Promise(resolve => setImmediate(resolve));
  assert.equal((await f.bulk(ids, "published")).updated, 12); assert.equal(f.state.maxActive, 4);
  await f.bulk(ids, "draft"); f.state.requests = []; f.state.failure = 503;
  f.add("manual");
  const result = await f.bulk([...ids, "manual"], "published");
  assert.equal(result.updated, 1); assert.equal(f.products.getProduct("manual").status, "published");
  assert.equal(result.failed, 12); assert.ok(f.state.requests.length <= 4);
  assert.ok(result.items.some(item => /validation is unavailable/.test(item.error)));
  assert.ok(ids.every(id => f.products.getProduct(id).status === "draft"));
});

test("batch input limits are validated before any writes", async t => {
  const f = fixture(t); f.add("valid"); const before = f.db.prepare("SELECT total_changes() AS n").get().n;
  for (const ids of [[], null, "valid", ["valid", "valid"], ["valid", 123], ["../bad"], Array.from({ length: 101 }, (_, i) => `id-${i}`)]) await assert.rejects(f.bulk(ids, "published"), /Select 1–100/);
  await assert.rejects(f.bulk(["valid"], "active"), /Select 1–100/);
  assert.equal(f.db.prepare("SELECT total_changes() AS n").get().n, before);
});

test("API permits only owners/admins and rejects staff, demo visitors and cross-origin requests", async t => {
  const f = fixture(t); f.add("valid"); const route = f.load(resolve("app/api/admin/products/bulk/route.ts"));
  const body = { productIds: ["valid"], status: "published" };
  assert.equal((await route.POST(f.request(null, body))).status, 401);
  assert.equal((await route.POST(f.request("staff", body))).status, 403);
  assert.equal((await route.POST(f.request("owner", body, { origin: "https://foreign.test" }))).status, 403);
  assert.equal((await route.POST(f.request("owner", body, { "x-printine-request": "" }))).status, 403);
  const enabled = process.env.PRINTINE_ADMIN_DEMO_ENABLED, secret = process.env.PRINTINE_ADMIN_DEMO_SECRET;
  process.env.PRINTINE_ADMIN_DEMO_ENABLED = "true"; process.env.PRINTINE_ADMIN_DEMO_SECRET = randomBytes(32).toString("hex");
  try {
    const token = f.load(resolve("lib/server/admin-demo-session.ts")).createAdminDemoSession().token;
    const response = await route.POST(f.request(token, body)); assert.equal(response.status, 403); assert.equal((await response.json()).code, "ADMIN_DEMO_READ_ONLY");
  } finally {
    if (enabled === undefined) delete process.env.PRINTINE_ADMIN_DEMO_ENABLED; else process.env.PRINTINE_ADMIN_DEMO_ENABLED = enabled;
    if (secret === undefined) delete process.env.PRINTINE_ADMIN_DEMO_SECRET; else process.env.PRINTINE_ADMIN_DEMO_SECRET = secret;
  }
  assert.equal(f.products.getProduct("valid").status, "draft");
  assert.equal((await route.POST(f.request("owner", body))).status, 200);
  assert.equal(f.products.getProduct("valid").status, "published");
  assert.equal((await route.POST(f.request("admin", { ...body, status: "draft" }))).status, 200);
  assert.equal(f.products.getProduct("valid").status, "draft");
});
