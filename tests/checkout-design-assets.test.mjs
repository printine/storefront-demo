import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const sourceId = "11111111-1111-4111-8111-111111111111", approvedId = "22222222-2222-4222-8222-222222222222";
const assetId = "fda_33333333-3333-4333-8333-333333333333";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const owner = { kind: "guest", id: "buyer" };

function fixture(t) {
  const sqlite = new DatabaseSync(":memory:"); sqlite.exec(readFileSync("db/schema.sql", "utf8")); sqlite.exec("PRAGMA foreign_keys=ON"); t.after(() => sqlite.close());
  sqlite.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('full','model','full_custom','model',2,'app','development','Shoes','shoes','published',1,1),('easy','design_product','easy_customize','work',4,'app','development','Hat','hat','published',1,1);
    INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('full-var','full','remote','35','FULL',7100),('easy-var','easy','remote','One','EASY',3000);`);
  const state = { checkoutGuard: false, archiveGuard: false, blockedNetwork: true, calls: [], resolverCalls: 0, connectionReads: 0,
    connection: { connected: true, appId: "app", environment: "development", scopes: ["orders:write"] }, fail: "", badAck: "", documentReads: 0, sizes: [], documentOverride: null };
  const db = {
    get isTransaction() { return sqlite.isTransaction; }, exec: sql => sqlite.exec(sql),
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return Object.fromEntries(["all", "get", "run"].map(method => [method, (...values) => {
        if (method !== "run" && /^\s*SELECT/i.test(sql)) {
          if ((state.checkoutGuard || state.archiveGuard) && /\bdesign_reference_json\b/.test(sql)) throw Error("Private documents must use INSERT SELECT or streaming, never get/all");
          if (state.checkoutGuard && /\bbytes\b/.test(sql) && !/length\(bytes\)/.test(sql)) throw Error("Checkout must copy images without loading bytes");
          if (state.archiveGuard && /FROM\s+customization_(?:images|drafts)/i.test(sql)) throw Error("Archive cannot reread a later customer draft or original");
        }
        return statement[method](...values);
      }]));
    },
    *textChunks(sql, ...values) {
      assert.match(sql, /^SELECT (design_reference_json|prepared_reference_json) FROM demo_order_item_designs WHERE order_id=\? AND item_index=\?$/);
      state.documentReads++;
      const row = sqlite.prepare(sql).get(...values), bytes = state.documentOverride ?? Buffer.from(Object.values(row)[0]);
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
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/easy-order-designs.ts")) return { resolveFrozenEasyOrderDesign: async (identity, reference, images) => {
        if (state.blockedNetwork) throw Error("Checkout cannot resolve approved images"); state.resolverCalls++;
        assert.equal(identity.digest, load(resolve("lib/server/order-artworks.ts")).artworkDigest(reference));
        assert.deepEqual(Buffer.from(images.get(sourceId).bytes), png);
        const resolved = structuredClone(reference), artworks = new Map(images);
        resolved.design_data.front.objects[1].src = `/api/store/customization-images/${approvedId}`;
        resolved.design_data.front.objects[1].originSrc = `/api/store/customization-images/${approvedId}`;
        artworks.set(approvedId, { id: approvedId, file_name: "approved.png", mime_type: "image/png", bytes: Buffer.concat([png, Buffer.from([1])]) });
        return { reference: resolved, artworks };
      } };
      if (path === resolve("lib/server/order-design-documents.ts")) {
        const actual = load(path);
        return { ...actual, prepareDesignDocuments: (payload, source, upload, persist) => actual.prepareDesignDocuments(payload, async item => {
          const document = await source(item);
          const bytes = gunzipSync(Buffer.from(await document.compressed.arrayBuffer()));
          assert.equal(document.byteLength, bytes.length, "byteLength must be captured after gzip finishes consuming the stream");
          state.sizes.push(document.byteLength); return document;
        }, upload, persist) };
      }
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError,
        connectionStatus: () => { state.connectionReads++; return state.connection; },
        verifySavedConnection: () => { throw Error("The parent job already verified the connection; per-item key-info is forbidden"); },
        printineRequest: async (path, init) => {
          if (state.blockedNetwork) throw Error("Checkout cannot contact Printine");
          state.calls.push({ path, method: init.method });
          if (/^\/v1\/orders\/design-assets\/[a-f0-9]{64}$/.test(path)) {
            if (state.fail === "document") throw Error("Synthetic document outage");
            const bytes = gunzipSync(Buffer.from(await init.body.arrayBuffer())), reference = JSON.parse(bytes.toString());
            assert.equal(load(resolve("lib/server/order-artworks.ts")).artworkDigest(reference), path.split("/").at(-1));
            return Response.json({ data: { schema_version: 1, asset_id: assetId, design_sha256: path.split("/").at(-1), byte_length: bytes.length, file_sha256: createHash("sha256").update(bytes).digest("hex") } });
          }
          if (path.endsWith("/artwork-manifest")) {
            if (state.fail === "manifest") throw Error("Synthetic manifest outage");
            return Response.json({ data: { registered: state.badAck !== "manifest" } });
          }
          if (path.includes("/artworks/")) {
            if (state.fail === "artwork") throw Error("Synthetic artwork outage");
            const digest = createHash("sha256").update(init.body).digest("hex"); assert.equal(digest, path.split("/").at(-1));
            return Response.json({ data: { archived: true, sha256: state.badAck === "artwork" ? "0".repeat(64) : digest } });
          }
          throw Error("This module must not create Printine orders");
        },
      };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  const artworks = load(resolve("lib/server/order-artworks.ts")), api = load(resolve("lib/server/checkout-design-assets.ts"));
  function order(id = "order") { sqlite.prepare("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES(?,?,?,?,'test@example.test','{}','[]',0,0,0,'Standard',1)").run(id, "P" + id, "hash-" + id, "key-" + id); }
  function image(imageOwner = owner) { sqlite.prepare("INSERT INTO customization_images VALUES(?,?,?,?,?,?,1)").run(sourceId, imageOwner.kind, imageOwner.id, "image/png", "original.png", png); }
  function full({ legacy = false, large = false } = {}) {
    image();
    const reference = { schemaVersion: 1, modelId: "model", modelVersion: 2, variantId: "full-var", sourceVariantId: "remote", print_areas: [{ id: "front", widthMm: 120, heightMm: 60 }],
      design_data: { front: { objects: [{ type: "image", src: `/api/store/customization-images/${sourceId}` }, ...(large ? Array.from({ length: 9000 }, (_, n) => ({ type: "path", left: n / 17, path: Array.from({ length: 6 }, (_, index) => ["C", n / 19, index, 3.141592653589793, 12.123456789, 21, 37]) })) : [])] } } };
    const manifest = artworks.collectOrderArtworks(db, reference, owner).manifest;
    sqlite.prepare("INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,order_artwork_manifest_json,revision,created_at,updated_at) VALUES('draft','guest','buyer','full','full-var','model',2,'app','development','[]',?,?,3,1,1)").run(JSON.stringify(reference), legacy ? null : JSON.stringify(manifest));
    return { identity: { productId: "full", variantId: "full-var", draftId: "draft", revision: 3, modelId: "model", modelVersion: 2, appId: "app", environment: "development", sourceVariantId: "remote", mode: "full_custom", owner }, reference, manifest };
  }
  function easy() {
    const originalOwner = { kind: "guest", id: "earlier-image-owner" }; image(originalOwner);
    const reference = { mode: "easy_customize", workId: "work", workRevision: 4, modelId: "model", modelVersion: 2, modelVariantId: "remote", variantId: "easy-var", print_areas: [{ id: "front", widthMm: 100, heightMm: 50 }],
      design_data: { front: { objects: [{ type: "image", src: `/api/store/customization-images/${sourceId}` }, { type: "image", src: "/api/store/easy-customization-assets/easy/approved.png?revision=4" }] } } };
    const digest = artworks.artworkDigest(reference), identity = { productId: "easy", variantId: "easy-var", draftId: "snapshot", revision: 1, modelId: "model", modelVersion: 2, appId: "app", environment: "development", sourceVariantId: "remote", mode: "easy_customize", owner, workId: "work", workRevision: 4, digest };
    sqlite.prepare("INSERT INTO easy_customization_snapshots(id,owner_kind,owner_id,product_id,variant_id,work_id,work_revision,model_id,model_version,model_variant_id,app_id,environment,design_digest,design_reference_json,view_id,created_at) VALUES('snapshot','guest','buyer','easy','easy-var','work',4,'model',2,'remote','app','development',?,?,'front',1)").run(digest, JSON.stringify(reference));
    return { identity, reference, prepared: { ...identity, id: "snapshot", specificationTitle: null, reference, artworks: new Map([[sourceId, { id: sourceId, file_name: "original.png", mime_type: "image/png", bytes: png, owner: originalOwner }]]) } };
  }
  return { sqlite, db, state, api, order, full, easy, tx: callback => load(resolve("lib/server/database-transaction.ts")).databaseTransaction(db, callback) };
}

test("Full checkout copies a large saved draft and original entirely locally without hydrating either body", async t => {
  const f = fixture(t), design = f.full({ large: true }); assert.ok(Buffer.byteLength(JSON.stringify(design.reference)) > 512000);
  f.state.checkoutGuard = true;
  f.tx(() => { f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity); });
  assert.equal(f.state.calls.length, 0); assert.equal(f.state.connectionReads, 0); assert.equal(f.state.documentReads, 0);
  const stored = f.sqlite.prepare("SELECT design_reference_json FROM demo_order_item_designs").get().design_reference_json;
  assert.equal(stored, JSON.stringify(design.reference)); assert.deepEqual(Buffer.from(f.sqlite.prepare("SELECT bytes FROM demo_order_item_checkout_images").get().bytes), png);
  f.state.checkoutGuard = false; f.state.archiveGuard = true; f.state.blockedNetwork = false;
  f.sqlite.exec("DELETE FROM customization_drafts;DELETE FROM customization_images");
  const reference = await f.api.archiveCheckoutDesign("order", 0); assert.equal(reference.artwork_archive_required, true); assert.equal(reference.design_sha256, design.manifest.design_sha256);
  assert.equal(f.state.documentReads, 1); assert.ok(f.state.sizes[0] > 512000);
  const calls = f.state.calls.length; f.state.blockedNetwork = true;
  assert.deepEqual(await f.api.archiveCheckoutDesign("order", 0), reference); assert.equal(f.state.calls.length, calls);
});

test("owner, revision, manifest digest and missing originals reject atomically with the order transaction", t => {
  const f = fixture(t), design = f.full();
  for (const patch of [{ revision: 4 }, { owner: { kind: "guest", id: "other" } }, { digest: "0".repeat(64) }]) {
    assert.throws(() => f.tx(() => { f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, { ...design.identity, ...patch }); }), /changed|unavailable/);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_orders").get().n, 0);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_designs").get().n, 0);
  }
  f.sqlite.exec("DELETE FROM customization_images");
  assert.throws(() => f.tx(() => { f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity); }), /changed|unavailable/);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_orders").get().n, 0); assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_checkout_images").get().n, 0);
});

test("legacy Full drafts create their missing manifest locally and retain the original revision", t => {
  const f = fixture(t), design = f.full({ legacy: true }); f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity);
  const row = f.sqlite.prepare("SELECT revision,order_artwork_manifest_json FROM customization_drafts").get();
  assert.equal(row.revision, 3); assert.equal(JSON.parse(row.order_artwork_manifest_json).design_sha256, design.manifest.design_sha256);
  assert.equal(f.state.calls.length, 0); assert.equal(f.state.connectionReads, 0);
});

test("Easy freezes the real original owner, rechecks digest, and retries only its persisted resolved design", async t => {
  const f = fixture(t), design = f.easy(); f.order(); f.state.checkoutGuard = true;
  f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity, design.prepared);
  assert.equal(f.sqlite.prepare("SELECT owner_id FROM demo_order_item_checkout_images").get().owner_id, "earlier-image-owner");
  assert.equal(f.state.resolverCalls, 0); assert.equal(f.state.calls.length, 0);
  f.state.checkoutGuard = false; f.state.archiveGuard = true; f.state.blockedNetwork = false; f.state.fail = "manifest";
  await assert.rejects(f.api.archiveCheckoutDesign("order", 0), /manifest outage/);
  let row = f.sqlite.prepare("SELECT prepared_reference_json,manifest_json,archive_reference_json FROM demo_order_item_designs").get();
  assert.ok(row.prepared_reference_json); assert.ok(row.manifest_json); assert.equal(row.archive_reference_json, null); assert.equal(f.state.resolverCalls, 1);
  f.sqlite.exec("DELETE FROM easy_customization_snapshots;DELETE FROM customization_images");
  f.state.fail = ""; const result = await f.api.archiveCheckoutDesign("order", 0); assert.equal(f.state.resolverCalls, 1);
  row = f.sqlite.prepare("SELECT prepared_reference_json,archive_reference_json FROM demo_order_item_designs").get();
  assert.equal(result.design_sha256, JSON.parse(row.archive_reference_json).design_sha256);
  assert.equal(JSON.parse(row.prepared_reference_json).design_data.front.objects[1].src, `/api/store/customization-images/${approvedId}`);
});

test("Easy snapshot ownership or digest changes after preparation cannot be copied", t => {
  const f = fixture(t), design = f.easy(); f.order();
  f.sqlite.exec("UPDATE easy_customization_snapshots SET design_digest='changed'");
  assert.throws(() => f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity, design.prepared), /changed/);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_designs").get().n, 0);
  assert.equal(f.state.calls.length, 0);
});

test("invalid archive acknowledgements retain all private data and never cache completion", async t => {
  const f = fixture(t), design = f.full(); f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity); f.state.blockedNetwork = false;
  for (const bad of ["manifest", "artwork"]) {
    f.state.badAck = bad;
    await assert.rejects(f.api.archiveCheckoutDesign("order", 0), /could not verify/);
    assert.equal(f.sqlite.prepare("SELECT archive_reference_json FROM demo_order_item_designs").get().archive_reference_json, null);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_checkout_images").get().n, 1);
  }
  f.state.badAck = ""; f.state.connection.appId = "other";
  const calls = f.state.calls.length; await assert.rejects(f.api.archiveCheckoutDesign("order", 0), /original Sandbox App/); assert.equal(f.state.calls.length, calls);
});

test("document limits stop uploads and leave frozen checkout attachments available for recovery", async t => {
  const f = fixture(t), design = f.full(); f.order(); f.api.freezeCheckoutDesign(f.db, "order", 0, design.identity); f.state.blockedNetwork = false;
  f.state.documentOverride = Buffer.alloc(32 * 1024 * 1024 + 1, 32);
  await assert.rejects(f.api.archiveCheckoutDesign("order", 0), /32 MB/); assert.equal(f.state.calls.length, 0);
  f.state.documentOverride = Buffer.from(JSON.stringify({ noise: randomBytes(9 * 1024 * 1024).toString("base64") }));
  await assert.rejects(f.api.archiveCheckoutDesign("order", 0), /8 MB/); assert.equal(f.state.calls.length, 0);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_designs").get().n, 1);
});

test("cleanup requires both accepted order and archive acknowledgement and stays within that fulfillment group", async t => {
  const f = fixture(t), design = f.full(); f.order(); f.order("other");
  for (const index of [0, 1, 2]) f.api.freezeCheckoutDesign(f.db, "order", index, design.identity);
  f.api.freezeCheckoutDesign(f.db, "other", 0, design.identity);
  f.sqlite.exec(`INSERT INTO demo_order_items_metadata VALUES('order','[{"title":"Public item"}]');
    INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,created_at) VALUES('group','order','one','printine','app','development',1),('other-group','order','two','printine','other','development',1);
    INSERT INTO demo_fulfillment_order_lines VALUES('group',0,1),('group',1,1),('other-group',2,1);
    INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,state,created_at,updated_at) VALUES('request','order','group','app','development','request-key','{}','pending',1,1);`);
  f.state.blockedNetwork = false; await f.api.archiveCheckoutDesign("order", 0); await f.api.archiveCheckoutDesign("order", 2); await f.api.archiveCheckoutDesign("other", 0);
  assert.equal(f.api.releaseCheckoutDesigns("order", "group"), 0);
  f.sqlite.exec("UPDATE printine_order_requests SET state='accepted',printine_order_id='remote'"); assert.equal(f.api.releaseCheckoutDesigns("order", "group"), 0);
  f.sqlite.exec("UPDATE printine_order_requests SET artwork_archived_at=1"); assert.equal(f.api.releaseCheckoutDesigns("order", "group"), 1);
  assert.deepEqual(f.sqlite.prepare("SELECT item_index FROM demo_order_item_designs WHERE order_id='order' ORDER BY item_index").all().map(row => row.item_index), [1, 2]);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_checkout_images WHERE order_id='order' AND item_index=0").get().n, 0);
  assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM demo_order_item_designs WHERE order_id='other'").get().n, 1);
  assert.equal(f.sqlite.prepare("SELECT metadata_json FROM demo_order_items_metadata WHERE order_id='order'").get().metadata_json, '[{"title":"Public item"}]');
});
