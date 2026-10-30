import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Module, createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  const cache = new Map();
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const require = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".")) return require(id);
      const path = resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/printine.ts")) return { PrintineApiError };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
    return mod.exports;
  }
  return { db, docs: load(resolve("lib/server/order-design-documents.ts")), stored: load(resolve("lib/server/frozen-order-documents.ts")), clips: load(resolve("lib/server/design-cliparts.ts")), artworks: load(resolve("lib/server/order-artworks.ts")) };
}
const snapshot = () => ({ schemaVersion: 1, modelId: "shoe", modelVersion: 6, variantId: "35", sourceVariantId: "remote-35",
  print_areas: [{ id: "left", widthMm: 120, heightMm: 60 }, { id: "right", widthMm: 120, heightMm: 60 }],
  design_data: Object.fromEntries(["left", "right"].map(id => [id, { objects: [{ type: "group", originSrc: "https://assets.printine.dev/files/cliparts/originals/clipart-7.svg", left: 82.331728, scaleX: .36718279,
    objects: Array.from({ length: 7821 }, (_, n) => ({ type: "path", path: [["M", n * .12345678, .823456789], ["C", 2, 4, 7, 1, 23, 11]], fill: "#abc", angle: 22.721, data: { original: "editable" } })) }] }])) });
const sha = text => createHash("sha256").update(text).digest("hex");
const assetId = "fda_11111111-1111-4111-8111-111111111111";

test("large order design uploads losslessly once, then only its immutable reference travels in the order", async t => {
  const { docs, artworks } = fixture(t), original = snapshot();
  const payload = { external_order_id: "order-P1", items: [{ external_item_id: "0", variant_id: "remote-35", design_snapshot: original }] };
  const staged = docs.stageDesignDocuments(payload);
  assert.ok(JSON.stringify(original).length > 512000); assert.ok(JSON.stringify(staged).length < 1000);
  assert.deepEqual(payload.items[0].design_snapshot, original);
  let calls = 0;
  const upload = async (path, init) => {
    calls++; assert.equal(init.method, "PUT"); assert.equal(init.headers["content-encoding"], "gzip");
    const text = await new Response(init.body.stream().pipeThrough(new DecompressionStream("gzip"))).text();
    assert.deepEqual(JSON.parse(text), original);
    assert.equal(text, artworks.canonicalArtwork(original));
    assert.equal(path, `/v1/orders/design-assets/${sha(text)}`);
    return Response.json({ data: { schema_version: 1, asset_id: assetId, design_sha256: sha(text), byte_length: Buffer.byteLength(text), file_sha256: sha(text) } });
  };
  const ready = await docs.prepareDesignDocuments(staged, () => original, upload);
  assert.equal(calls, 1); assert.equal(ready.items[0].variant_id, "remote-35");
  assert.deepEqual(ready.items[0].design_snapshot_reference, { asset_id: assetId, design_sha256: sha(artworks.canonicalArtwork(original)) });
  assert.equal(ready.items[0].design_snapshot, undefined); assert.equal(ready.items[0]._design_snapshot_pending, undefined);
  assert.deepEqual(await docs.prepareDesignDocuments(ready, () => { throw Error("must not load a mutable draft"); }, upload), ready);
  assert.equal(calls, 1);
});

test("small legacy snapshots retain their inline contract; aggregate snapshots compact without relaxing preview limits", t => {
  const { docs } = fixture(t), small = { design_data: { front: { objects: [{ type: "text", text: "Hello" }] } } };
  const original = { items: [{ design_snapshot: small }] };
  assert.deepEqual(docs.stageDesignDocuments(original), original);
  const medium = { design_data: { front: { objects: [], note: "a".repeat(400000) } } };
  const staged = docs.stageDesignDocuments({ items: Array.from({ length: 8 }, () => ({ design_snapshot: medium })) });
  assert.ok(staged.items.every(item => item._design_snapshot_pending));
  assert.throws(() => docs.stageDesignDocuments({ items: [{ design_snapshot: small, preview: { base64: "a".repeat(3000000) } }] }), error => error.status === 422);
});

test("changed frozen designs and invalid receipts fail before an order can be submitted", async t => {
  const { docs } = fixture(t), original = snapshot();
  const staged = docs.stageDesignDocuments({ items: [{ external_item_id: "0", design_snapshot: original }] });
  await assert.rejects(docs.prepareDesignDocuments(staged, () => ({ ...original, modelVersion: 7 }), () => { throw Error("must not upload"); }), error => error.status === 409);
  await assert.rejects(docs.prepareDesignDocuments(staged, () => original, async () => Response.json({ data: { asset_id: assetId, design_sha256: "0".repeat(64) } })), error => error.status === 502);
  assert.ok(staged.items[0]._design_snapshot_pending); assert.equal(staged.items[0].design_snapshot_reference, undefined);
});

test("stored multi-line designs stream one frozen line losslessly without loading either object graph", async t => {
  const { db, stored, docs, artworks } = fixture(t);
  const references = [snapshot(), { design_data: { hat: { objects: [{ type: "text", text: '中文 😀 \ud800 \\"', left: .12345678912345678 }] } } }];
  const items = references.map((designReference, index) => ({ title: "item"+index, quantity: index+1,
    designSnapshot: { appId: "app", environment: "development", modelVersion: 1, designReference } }));
  const encoded = Buffer.from(JSON.stringify(items)); let reads=0;
  // Production-style chunk source: a full SELECT items_json must never happen.
  db.textChunks = function* (query, orderId) { assert.equal(query,"SELECT items_json FROM demo_orders WHERE id=?"); assert.equal(orderId,"order"); reads++;
    for(let n=0;n<encoded.length;n+=37)yield encoded.subarray(n,n+37); };
  db.exec("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES('order','ORDER','hash','key','x@example.test','{}','must-not-parse',0,0,0,'Standard',1)");
  references.forEach((reference,index)=>db.prepare("INSERT INTO demo_order_item_artwork_manifests VALUES(?,?,?)").run("order",index,JSON.stringify({design_sha256:artworks.artworkDigest(reference)})));
  const metadata=await stored.frozenOrderItemMetadata("order",0);
  assert.equal(metadata.title,"item0");assert.equal(metadata.designSnapshot.appId,"app");assert.equal(metadata.designSnapshot.designReference,undefined);
  assert.deepEqual(stored.frozenOrderItemsMetadata("order"),items.map(item=>({title:item.title,quantity:item.quantity,designSnapshot:{appId:"app",environment:"development",modelVersion:1}})));
  const large=stored.frozenOrderDesignInfo("order",0), small=stored.frozenOrderDesignInfo("order",1);
  assert.equal(large.inlineDesign,null);assert.equal(large.designSha256,artworks.artworkDigest(references[0]));
  assert.deepEqual(small.inlineDesign,references[1]);assert.equal(small.designSha256,artworks.artworkDigest(references[1]));
  const staged={items:references.map((reference,index)=>({external_item_id:String(index),_design_snapshot_pending:{design_sha256:artworks.artworkDigest(reference)}}))};
  const persisted=[];let uploads=0;
  const ready=await docs.prepareDesignDocuments(staged, item=>stored.frozenOrderDesignDocument("order",Number(item.external_item_id),"app","development"), async (path,init)=>{
    const index=uploads++, text=await new Response(init.body.stream().pipeThrough(new DecompressionStream("gzip"))).text();
    assert.deepEqual(JSON.parse(text),references[index]);assert.equal(artworks.artworkDigest(JSON.parse(text)),artworks.artworkDigest(references[index]));
    const digest=artworks.artworkDigest(references[index]);assert.equal(path,"/v1/orders/design-assets/"+digest);
    return Response.json({data:{schema_version:1,asset_id:assetId,design_sha256:digest,byte_length:Buffer.byteLength(text),file_sha256:sha(text)}});
  },partial=>persisted.push(structuredClone(partial)));
  assert.equal(uploads,2);assert.equal(reads,5);assert.equal(persisted.length,2);
  assert.ok(persisted[0].items[0].design_snapshot_reference);assert.ok(persisted[0].items[1]._design_snapshot_pending);
  assert.ok(ready.items.every(item=>item.design_snapshot_reference));
  await assert.rejects(stored.frozenOrderDesignDocument("order",0,"another-app","development"),e=>e.status===409);
});

test("partly uploaded order documents retain their verified references when a later upload fails", async t => {
  const { docs } = fixture(t), originals = [{ text: "first" }, { text: "second" }];
  const staged = { items: originals.map((source,index)=>({external_item_id:String(index),_design_snapshot_pending:{design_sha256:sha(JSON.stringify(source))}})) };
  let saved, calls = 0;
  const upload = async () => {
    const index = calls++;
    if (index === 1) throw Error("Synthetic interrupted second upload");
    const text=JSON.stringify(originals[index]);
    return Response.json({data:{schema_version:1,asset_id:assetId,design_sha256:sha(text),byte_length:Buffer.byteLength(text),file_sha256:sha(text)}});
  };
  await assert.rejects(docs.prepareDesignDocuments(staged,item=>originals[Number(item.external_item_id)],upload,partial=>{saved=structuredClone(partial)}),/interrupted/);
  assert.ok(saved.items[0].design_snapshot_reference);assert.ok(saved.items[1]._design_snapshot_pending);
  const retried=await docs.prepareDesignDocuments(saved,item=>{assert.equal(item.external_item_id,"1");return originals[1]},async()=>{
    const text=JSON.stringify(originals[1]);
    return Response.json({data:{schema_version:1,asset_id:assetId,design_sha256:sha(text),byte_length:Buffer.byteLength(text),file_sha256:sha(text)}});
  });
  assert.ok(retried.items.every(item=>item.design_snapshot_reference));
});

test("only official original raster clipart URLs are eligible for private import", t => {
  const { clips } = fixture(t);
  assert.equal(clips.officialClipartUrl("https://assets.printine.dev/files/cliparts/originals/clipart-20.png"), "https://assets.printine.dev/files/cliparts/originals/clipart-20.png");
  for (const source of ["http://assets.printine.dev/files/cliparts/originals/clipart-20.png", "https://assets.printine.dev.attacker.test/files/cliparts/originals/clipart-20.png", "https://assets.printine.dev/files/cliparts/originals/clipart-20.png?url=http://localhost", "https://assets.printine.dev/files/cliparts/originals/clipart-7.svg", "http://127.0.0.1/clipart-20.png", "blob:example", "https://user:pass@assets.printine.dev/files/cliparts/originals/clipart-20.png"]) assert.equal(clips.officialClipartUrl(source), null);
});

test("official PNG clipart keeps exact original bytes and geometry, deduplicates per owner, and freezes with matching digest", async t => {
  const { clips, db, artworks } = fixture(t), owner = { kind: "customer", id: "one" };
  for (const id of ["one", "two"]) db.prepare("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES(?,?,?,?,1,1)").run(id,id,"Buyer",id+"@example.invalid");
  const originalFetch = globalThis.fetch; t.after(() => { globalThis.fetch = originalFetch; });
  const bytes = new Uint8Array(48); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); bytes[30] = 94;
  let calls = 0;
  globalThis.fetch = async (url, init) => { calls++; assert.equal(init.redirect, "manual"); return new Response(bytes); };
  const image = { type: "image", src: "https://assets.printine.dev/files/cliparts/originals/clipart-20.png", left: 84.172983, angle: 45, scaleX: .714 };
  const data = { face: { objects: [{ type: "group", objects: [image] }] } };
  await clips.archiveDesignCliparts(owner, data);
  assert.equal(image.left, 84.172983); assert.equal(image.scaleX, .714); assert.equal(image.angle, 45);
  assert.match(image.src, /^\/api\/store\/customization-images\//); assert.equal(image.originSrc, image.src);
  assert.deepEqual(db.prepare("SELECT bytes FROM customization_images").get().bytes, bytes);
  await clips.archiveDesignCliparts(owner, { face: { objects: [{ ...image, src: image.printineOriginalSource, originSrc: image.printineOriginalSource }] } });
  assert.equal(calls, 1);
  await clips.archiveDesignCliparts({ kind: "customer", id: "two" }, { face: { objects: [{ ...image, src: image.printineOriginalSource, originSrc: image.printineOriginalSource }] } });
  assert.equal(calls, 2); assert.equal(db.prepare("SELECT count(*) AS n FROM customization_images").get().n, 2);
  db.exec("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES('order','ORDER','hash','key','x@example.test','{}','[]',0,0,0,'Standard',1)");
  const frozen = { design_data: data, print_areas: [{ id: "face" }] };
  const manifest = artworks.freezeOrderArtworks(db, "order", 0, frozen, owner);
  assert.equal(manifest.design_sha256, sha(artworks.canonicalArtwork(frozen)));
  assert.equal(manifest.artworks.length, 1); assert.equal(manifest.artworks[0].sha256, sha(bytes));
  assert.throws(() => artworks.freezeOrderArtworks(db, "order", 1, frozen, { kind: "customer", id: "other" }), /not owned/);
});

test("redirected official clipart is rejected without importing bytes or changing the design", async t => {
  const { clips, db } = fixture(t), owner = { kind: "guest", id: "owner" };
  const originalFetch = globalThis.fetch; t.after(() => { globalThis.fetch = originalFetch; });
  const source = "https://assets.printine.dev/files/cliparts/originals/clipart-20.png";
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++; assert.equal(url, source); assert.equal(init.redirect, "manual");
    return new Response(null, { status: 302, headers: { Location: "https://other.example.test/original.png" } });
  };
  const data = { face: { objects: [{ type: "image", src: source, left: 12.34 }] } };
  const before = structuredClone(data);
  await assert.rejects(clips.archiveDesignCliparts(owner, data), /could not be archived/);
  assert.equal(calls, 1); assert.deepEqual(data, before);
  assert.equal(db.prepare("SELECT count(*) AS n FROM customization_images").get().n, 0);
});
