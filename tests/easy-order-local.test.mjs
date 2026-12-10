import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const imageId = "11111111-1111-4111-8111-111111111111";
const origin = "https://shop.invalid";
function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('easy','design_product','easy_customize','work',4,'model','app','development','Hat','hat','published',1,1);
    INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('variant','easy','Default','HAT',5000)`);
  const owner = { kind: "guest", id: "buyer" }, requests = [], cache = new Map();
  const source = "/api/store/easy-customization-assets/easy/design/asset.png?revision=4";
  const state = { offline: false, contextReads: 0, connection: { connected: true, appId: "app", environment: "development" },
    response: () => new Response(png, { headers: { "content-type": "image/png" } }), active: 0, peak: 0, gate: null };
  const context = { workId: "work", revision: 4, modelId: "model", modelVersion: 3, modelVariantId: "size-one",
    capabilities: { editable: true }, customization: { fields: [
      { layer_id: "photo", placementId: "front", type: "image", label: "Photo", permissions: { replace: true, move: true } },
      { layer_id: "name", placementId: "front", type: "text", label: "Name", max_length: 30, permissions: { edit: true } },
    ] },
    model: { variants: [{ id: "size-one", name: "ONESIZE", optionValues: { Size: "ONESIZE" } }] },
    store: { productId: "easy", variantId: "variant" }, basePlate: { areas: [], renders: [] }, previewViews: [{ viewId: "studio" }],
    printAreas: [{ id: "front", name: "Front", widthMm: 200, heightMm: 100, maskAssetId: "mask" }],
    assets: [{ id: "approved", role: "artwork", mime: "image/png", url: source }],
    designReference: { design_data: { front: { objects: [
      { id: "fixed", type: "image", src: source, source: { kind: "approved_design_asset", assetId: "approved" } },
      { id: "photo", type: "image", src: source, customConfig: { moveable: true } },
      { id: "name", type: "text", text: "Hello", customConfig: { maxCount: 30 } },
    ] } } } };
  state.remoteContext = () => ({ schemaVersion: 1, mode: "easy_customize", workId: "work", revision: 4, modelId: "model", modelVersion: 3,
    manifest: { id: "model", version: 3, variants: [{ id: "size-one" }] },
    assets: context.assets.map(asset => ({ ...asset, url: asset.url.replace("/api/store/easy-customization-assets/easy/", "/v1/design-products/work/customization-assets/") })) });
  class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  function product() {
    const row = db.prepare("SELECT * FROM store_products WHERE id='easy'").get();
    if (!row || row.status !== "published" || !state.connection.connected || state.connection.appId !== row.source_app_id || state.connection.environment !== row.source_environment)
      throw new ApiError("Product connection unavailable", 409);
    return { id: row.id, sourceId: row.source_id, sourceVersion: row.source_version, sourceModelId: row.source_model_id,
      sourceAppId: row.source_app_id, sourceEnvironment: row.source_environment,
      variants: db.prepare("SELECT * FROM store_product_variants WHERE product_id='easy'").all().map(item => ({ id: item.id, status: item.status, priceCents: item.price_cents, sourceVariantId: item.source_variant_id })) };
  }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file), req = createRequire(file); cache.set(file, mod);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return req(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/easy-customization-context.ts")) return { easyCustomizationProduct: product,
        easyCustomizationContext: async () => { state.contextReads++; if (state.offline) throw new Error("Printine offline"); return structuredClone(context); } };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError: ApiError, connectionStatus: () => state.connection,
        printineRequest: async path => {
          requests.push(path); if (state.offline) throw new Error("Printine offline");
          if (path.includes("/customization-context?")) return Response.json(state.remoteContext());
          state.active++; state.peak = Math.max(state.peak, state.active);
          try { if (state.gate) await state.gate; return state.response(path); } finally { state.active--; }
        } };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  const snapshots = load(resolve("lib/server/easy-cart-snapshots.ts"));
  const api = load(resolve("lib/server/easy-order-designs.ts")), artwork = load(resolve("lib/server/order-artworks.ts"));
  async function save({ upload = false, snapshotOwner = owner, owners = [owner] } = {}) {
    const designData = structuredClone(context.designReference.design_data); designData.front.objects[2].text = "My hat";
    if (upload) {
      db.prepare("INSERT INTO customization_images(id,owner_kind,owner_id,mime_type,file_name,bytes,created_at) VALUES(?,?,?,?,?,?,1)")
        .run(imageId, owner.kind, owner.id, "image/png", "original.png", png);
      designData.front.objects[1].src = designData.front.objects[1].originSrc = `/api/store/customization-images/${imageId}`;
    }
    const saved = await snapshots.saveEasyCartSnapshot(snapshotOwner, owners, { productId: "easy", variantId: "variant", viewId: "studio", workId: "work", workRevision: 4,
      modelId: "model", modelVersion: 3, modelVariantId: "size-one", designData }, origin);
    await snapshots.saveEasyCartPreview(saved.id, owners, png, "image/png");
    return { productId: "easy", variantId: "variant", quantity: 1, personalizationMode: "easy_customize", designSessionId: saved.id, designReference: "1" };
  }
  function rewrite(id, edit, digest = true) {
    const ref = JSON.parse(db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(id).design_reference_json); edit(ref);
    db.prepare("UPDATE easy_customization_snapshots SET design_reference_json=?,design_digest=CASE WHEN ? THEN ? ELSE design_digest END WHERE id=?")
      .run(JSON.stringify(ref), Number(digest), artwork.artworkDigest(ref), id);
    return ref;
  }
  return { db, owner, state, context, requests, api, artwork, save, rewrite };
}

test("saved approved image allowlist and true print dimensions support checkout with Printine fully offline", async t => {
  const f = fixture(t), line = await f.save(); f.state.offline = true; const reads = f.state.contextReads;
  const prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  assert.equal(prepared.reference.print_areas[0].widthMm, 200);
  assert.deepEqual(prepared.reference._easy_assets, [{ source: f.context.assets[0].url, id: "approved", mime: "image/png", role: "artwork" }]);
  assert.equal(f.artwork.artworkDigest(prepared.reference), prepared.digest);
  assert.equal(prepared.sourceVariantId, "size-one"); assert.equal(prepared.productId, "easy"); assert.equal(prepared.variantId, "variant");
  assert.equal((await f.api.prepareEasyOrderDesigns([line], [f.owner], origin)).size, 1);
  assert.equal(f.state.contextReads, reads); assert.deepEqual(f.requests, []);
});

test("checkout freezes original upload bytes and their actual authorized guest owner independently of snapshot owner", async t => {
  const f = fixture(t), customer = { kind: "customer", id: "account" }, owners = [customer, f.owner];
  f.db.prepare("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('account','Alex','Buyer','account@example.invalid',1,1)").run();
  const line = await f.save({ upload: true, snapshotOwner: customer, owners });
  f.state.offline = true;
  const prepared = f.api.prepareEasyOrderDesignsLocal([line], owners).get(line.designSessionId);
  assert.deepEqual(prepared.owner, customer); assert.deepEqual(prepared.artworks.get(imageId).owner, f.owner);
  f.db.prepare("UPDATE customization_images SET bytes=? WHERE id=?").run(Buffer.from("changed"), imageId);
  assert.deepEqual(Buffer.from(prepared.artworks.get(imageId).bytes), png);
  assert.throws(() => f.api.prepareEasyOrderDesignsLocal([line], [customer]), /original artwork.*owned/i);
  f.db.exec("DELETE FROM customization_images; DELETE FROM easy_customization_snapshots; DELETE FROM store_product_variants; DELETE FROM store_products");
  f.state.offline = false;
  const resolved = await f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  assert.deepEqual(Buffer.from(resolved.artworks.get(imageId).bytes), png, "background uses the private frozen copy, not a current library row");
});

test("local checkout rejects owner, local revision/App/environment, SKU binding, integrity and missing-preview changes", async t => {
  for (const [name, mutate, owners] of [
    ["owner", () => {}, [{ kind: "guest", id: "other" }]],
    ["revision", f => f.db.exec("UPDATE store_products SET source_version=5")],
    ["App", f => f.db.exec("UPDATE store_products SET source_app_id='other'")],
    ["environment", f => f.db.exec("UPDATE store_products SET source_environment='production'")],
    ["SKU binding", f => f.db.exec("UPDATE store_product_variants SET source_variant_id='other'")],
    ["SKU availability", f => f.db.exec("UPDATE store_product_variants SET status='draft'")],
    ["integrity", (f, line) => f.rewrite(line.designSessionId, ref => { ref.design_data.front.objects[2].text = "tampered"; }, false)],
    ["Model identity", f => f.db.exec("UPDATE easy_customization_snapshots SET model_version=99")],
    ["specification", f => f.db.exec("UPDATE easy_customization_snapshots SET model_variant_id=NULL")],
    ["preview", f => f.db.exec("UPDATE easy_customization_snapshots SET mime_type=NULL")],
    ["preview identity", f => f.db.exec("UPDATE easy_customization_snapshots SET view_id='other'")],
  ]) await t.test(name, async t => {
    const f = fixture(t), line = await f.save(); mutate(f, line); f.state.offline = true;
    assert.throws(() => f.api.prepareEasyOrderDesignsLocal([line], owners ?? [f.owner]), error => error.status === 409);
    assert.deepEqual(f.requests, []);
  });
});

test("even a re-digested snapshot cannot turn an approved image into an arbitrary URL or another work's proxy", async t => {
  for (const source of ["https://evil.invalid/image.png", "https://shop.invalid/api/store/easy-customization-assets/easy/design/asset.png?revision=4",
    "/api/store/easy-customization-assets/other/design/asset.png?revision=4", "/api/store/easy-customization-assets/easy/design/asset.png?revision=5",
    "/api/store/easy-customization-assets/easy/design/asset.png?revision=4&revision=4", "/api/store/easy-customization-assets/easy/%2E%2E/image.png?revision=4",
    "/api/store/easy-customization-assets/easy/design%2Fasset.png?revision=4"]) await t.test(source, async t => {
    const f = fixture(t), line = await f.save(); f.rewrite(line.designSessionId, ref => { ref.design_data.front.objects[0].src = source; });
    assert.throws(() => f.api.prepareEasyOrderDesignsLocal([line], [f.owner]), /source is invalid/); assert.deepEqual(f.requests, []);
  });
});

test("background resolves fixed approved bytes only and produces identical final document identities on retries", async t => {
  const f = fixture(t), line = await f.save(), prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  const first = await f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  const second = await f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  assert.deepEqual(first.reference, second.reference); assert.equal(f.artwork.artworkDigest(first.reference), f.artwork.artworkDigest(second.reference));
  assert.deepEqual([...first.artworks.keys()], [...second.artworks.keys()]); assert.equal(first.reference._easy_assets, undefined);
  assert.equal(first.reference.asset_provenance[0].asset_id, "approved"); assert.equal(prepared.reference._easy_assets.length, 1);
  assert.equal(first.reference.design_data.front.objects[0].source, undefined);
  assert.deepEqual(f.requests, Array(2).fill("/v1/design-products/work/customization-assets/design/asset.png?revision=4"));
  const sources = f.artwork.collectOrderArtworks(f.db, first.reference, prepared.owner, first.artworks);
  assert.equal(sources.originals.size, 1); assert.equal(sources.manifest.faces[0].width_mm, 200);
});

test("legacy carts defer fixed-revision context and image allowlist validation until background preparation", async t => {
  const f = fixture(t), line = await f.save(); f.rewrite(line.designSessionId, ref => { delete ref._easy_assets; });
  f.state.offline = true; const prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  assert.deepEqual(f.requests, []); f.state.offline = false;
  await f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  assert.deepEqual(f.requests, ["/v1/design-products/work/customization-context?revision=4", "/v1/design-products/work/customization-assets/design/asset.png?revision=4"]);
  f.requests.length = 0; f.state.remoteContext = () => ({ schemaVersion: 1, workId: "work", revision: 5 });
  await assert.rejects(f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks), /identity or integrity/);
  assert.deepEqual(f.requests, ["/v1/design-products/work/customization-context?revision=4"]);
});

test("background fails closed on changed App/environment, revoked resources, MIME mismatch or missing private image without mutating the frozen order", async t => {
  for (const [name, mutate, expected] of [
    ["App", f => { f.state.connection.appId = "other"; }, /original App/],
    ["environment", f => { f.state.connection.environment = "production"; }, /original App/],
    ["withdrawn", f => { f.state.response = () => new Response("withdrawn", { status: 404 }); }, /unavailable/],
    ["MIME", f => { f.state.response = () => new Response(png, { headers: { "content-type": "image/jpeg" } }); }, /content is invalid/],
    ["descriptor MIME", (f, line) => { f.rewrite(line.designSessionId, ref => { ref._easy_assets[0].mime = "image/webp"; }); }, /content type changed/],
  ]) await t.test(name, async t => {
    const f = fixture(t), line = await f.save();
    if (name === "descriptor MIME") mutate(f, line);
    const prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId), before = JSON.stringify(prepared.reference);
    if (name !== "descriptor MIME") mutate(f, line);
    await assert.rejects(f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks), expected);
    assert.equal(JSON.stringify(prepared.reference), before);
  });
  const f = fixture(t), line = await f.save({ upload: true }), prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  await assert.rejects(f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, new Map()), /private original artwork is missing/);
  assert.deepEqual(f.requests, []);
});

test("background bounds approved image reads to three and provenance stays deterministic despite completion order", async t => {
  const f = fixture(t);
  for (let i = 0; i < 5; i++) {
    const source = `/api/store/easy-customization-assets/easy/design/${i}.png?revision=4`;
    f.context.assets.push({ id: `image-${i}`, role: "image", mime: "image/png", url: source });
    f.context.designReference.design_data.front.objects.push({ id: `image-${i}`, type: "image", src: source });
  }
  const line = await f.save(), prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  let release; f.state.gate = new Promise(resolve => { release = resolve; });
  const pending = f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  await new Promise(resolve => setImmediate(resolve)); assert.equal(f.state.active, 3); release();
  const result = await pending; assert.equal(f.state.peak, 3); assert.equal(result.reference.asset_provenance.length, 6);
  assert.deepEqual(result.reference.asset_provenance.map(asset => asset.asset_id), ["image-0", "image-1", "image-2", "image-3", "image-4", "approved"]);
});

test("an App switch while approved image bytes are in flight fails before any resolved document can be returned", async t => {
  const f = fixture(t), line = await f.save(), prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  let release; f.state.gate = new Promise(resolve => { release = resolve; });
  const pending = f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks);
  const rejected = assert.rejects(pending, /original App/);
  await new Promise(resolve => setImmediate(resolve)); f.state.connection.appId = "other"; release(); await rejected;
  assert.equal(f.state.active, 0); assert.equal(prepared.reference._easy_assets.length, 1);
});

test("approved image body size and total artwork budget are enforced in background preparation", async t => {
  const f = fixture(t), line = await f.save(), prepared = f.api.prepareEasyOrderDesignsLocal([line], [f.owner]).get(line.designSessionId);
  f.state.response = () => new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < 11; i++) controller.enqueue(new Uint8Array(1024 * 1024)); controller.close();
  } }), { headers: { "content-type": "image/png" } });
  await assert.rejects(f.api.resolveFrozenEasyOrderDesign(prepared, prepared.reference, prepared.artworks), error => error.status === 413);
  assert.equal(f.state.active, 0);
  const total = fixture(t);
  for (let i = 0; i < 5; i++) {
    const source = `/api/store/easy-customization-assets/easy/design/${i}.png?revision=4`;
    total.context.assets.push({ id: `large-${i}`, role: "image", mime: "image/png", url: source });
    total.context.designReference.design_data.front.objects.push({ id: `large-${i}`, type: "image", src: source });
  }
  const cart = await total.save(), frozen = total.api.prepareEasyOrderDesignsLocal([cart], [total.owner]).get(cart.designSessionId);
  const bytes = new Uint8Array(7_000_000); bytes.set(png);
  total.state.response = () => new Response(bytes, { headers: { "content-type": "image/png" } });
  await assert.rejects(total.api.resolveFrozenEasyOrderDesign(frozen, frozen.reference, frozen.artworks), error => error.status === 413);
  assert.equal(total.state.active, 0);
});
