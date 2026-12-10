import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64");
const uploadedId = "11111111-1111-4111-8111-111111111111";
function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('easy','design_product','easy_customize','work',4,'umbrella','app','development','Umbrella','umbrella','published',1,1);
    INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('easy-variant','easy','Default','UMBRELLA-1',5000);
    INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('full','model','full_custom','shoe',2,'app','development','Shoe','shoe','published',1,1);
    INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('full-variant','full','shoe-36','36','SHOE-1',7100);
    INSERT INTO shipping_meta(id,version,updated_at) VALUES(1,1,1);
    INSERT INTO shipping_zones(id,name,active,sort_order) VALUES('zone','US',1,0);
    INSERT INTO shipping_zone_countries VALUES('zone','US');
    INSERT INTO shipping_options(id,zone_id,name,service_code,active,price_cents,min_days,max_days,sort_order) VALUES('standard','zone','Standard','STD',1,1200,3,7,0)`);
  const owner = { kind: "guest", id: "buyer" }, calls = [];
  const approved = "/api/store/easy-customization-assets/easy/asset.png?revision=4";
  const context = { workId: "work", revision: 4, modelId: "umbrella", modelVersion: 3, modelVariantId: "umbrella-one",
    capabilities: { editable: true }, customization: { fields: [
      { layer_id: "photo", placementId: "front", type: "image", label: "Photo", permissions: { replace: true, move: true } },
      { layer_id: "name", placementId: "front", type: "text", label: "Name", max_length: 50, permissions: { edit: true } },
    ] },
    model: { variants: [{ id: "umbrella-one", name: "ONESIZE", optionValues: { Size: "ONESIZE" } }] },
    store: { productId: "easy", variantId: "easy-variant", sourceVariantId: null },
    basePlate: { areas: [{ name: "front", display_name: "Front", width: 1600, height: 800 }], renders: [] },
    printAreas: [{ id: "front", name: "Front", widthMm: 200, heightMm: 100, maskAssetId: "front-mask" }],
    previewViews: [{ viewId: "studio" }],
    assets: [{ id: "asset.png", url: approved, role: "image", mime: "image/png" }],
    designReference: { design_data: { front: { workspaceMetadata: { width: 1600, height: 800 }, objects: [
      { id: "fixed", type: "image", src: approved, source: {kind:"approved_design_asset",assetId:"asset.png"} },
      { id: "name", type: "text", text: "Hello", customConfig: { maxCount: 50 } },
      { id: "photo", type: "image", src: approved, customConfig: { moveable: true } },
    ] } } } };
  const product = { id: "easy", sourceId: "work", sourceVersion: 4, sourceAppId: "app", sourceEnvironment: "development", sourceModelId: "umbrella", variants: [{id:"easy-variant",status:"active",priceCents:5000}] };
  let remote, failAssets = false;
  const remoteDesigns=new Map(), remoteManifests=new Map(), remoteOriginals=new Map(), remoteOrders=new Map(), callbacks=[];
  const control={active:0,peak:0,gate:null,contextReads:0,offline:false,failAfterCreate:false,withdrawAfterArchive:false};
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const req = createRequire(file);
    mod.require = id => {
      if (id === "next/server") return { ...req(id), after: callback => callbacks.push(callback) };
      if (!id.startsWith(".") && !id.startsWith("@/")) return req(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/printine.ts")) return {
        PrintineApiError, connectionStatus: () => ({ connected: true, appId: "app", environment: "development", scopes:["orders:write","orders:read"] }),
        verifySavedConnection: async () => { calls.push({path:"/v1/key-info"}); if(control.offline)throw new Error("Printine offline");
          return { appId: "app", environment: "development", scopes: ["orders:write", "orders:read"] }; },
        printineRequest: async (path, init = {}) => {
          calls.push({ path, init });
          if (control.offline) throw new PrintineApiError("Printine offline",503);
          if (path === "/v1/design-products/work") {
            if (control.withdrawAfterArchive && remoteManifests.size) throw new PrintineApiError("Approved design product not found",404);
            return Response.json({id:"work",revision:4,mode:"easy_customize",modelId:"umbrella",modelVersion:3,orderEligibility:{eligible:true}});
          }
          if (path === "/v1/design-products/work/customization-context?revision=4") return Response.json({schemaVersion:1,mode:"easy_customize",workId:"work",revision:4,modelId:"umbrella",modelVersion:3,
            manifest:{id:"umbrella",version:3,variants:[{id:"umbrella-one"}]},assets:context.assets.map(asset=>({...asset,url:asset.url.replace("/api/store/easy-customization-assets/easy/","/v1/design-products/work/customization-assets/")}))});
          if (path.includes("/customization-assets/")) {
            control.active++; control.peak=Math.max(control.peak,control.active);
            try { if(control.gate) await control.gate; return new Response(failAssets ? "missing" : png, { status: failAssets ? 404 : 200, headers: { "content-type": "image/png" } }); }
            finally { control.active--; }
          }
          if (/^\/v1\/orders\/design-assets\/[a-f0-9]{64}$/.test(path)) {
            const text=await new Response(init.body.stream().pipeThrough(new DecompressionStream("gzip"))).text();
            const sha=path.split("/").at(-1);remoteDesigns.set(sha,JSON.parse(text));
            return Response.json({data:{schema_version:1,asset_id:"fda_11111111-1111-4111-8111-111111111111",design_sha256:sha,byte_length:Buffer.byteLength(text),file_sha256:createHash("sha256").update(text).digest("hex")}});
          }
          if (/^\/v1\/orders\/design-assets\/.+\/artwork-manifest$/.test(path)) {
            const manifest=JSON.parse(init.body);remoteManifests.set(manifest.design_sha256,manifest);return Response.json({data:{registered:true}});
          }
          if (/^\/v1\/orders\/design-assets\/.+\/artworks\/.+$/.test(path)) {
            const sha=path.split("/").at(-1);remoteOriginals.set(sha,init.body);return Response.json({data:{archived:true,sha256:sha}});
          }
          if (/^\/v1\/orders\/design-assets\/[a-f0-9]{64}\/seal$/.test(path)) {
            const input=JSON.parse(init.body);
            assert.equal(input.asset_id,"fda_11111111-1111-4111-8111-111111111111");
            assert.ok(remoteManifests.has(path.split("/").at(-2)));
            return Response.json({data:{preparation_id:"pdp_11111111-1111-4111-8111-111111111111",
              product_id:input.product_id,product_revision:input.product_revision,variant_id:input.variant_id,quantity:input.quantity,
              model_id:"umbrella",model_version:3,external_order_id:input.external_order_id,external_item_id:input.external_item_id}});
          }
          if (path === "/v1/orders") {
            const body = JSON.parse(init.body);
            const key=new Headers(init.headers).get("idempotency-key"), previous=remoteOrders.get(key);
            if(previous){assert.equal(previous.body,init.body);remote=previous.order;return Response.json({data:remote});}
            remote = { id: "remote-order", app_id: "app", environment: "development", status: "created", order_version: 1, external_order_id: body.external_order_id,
              funding:{simulation:true,mode:"manual",status:"awaiting_quote",review_required:false,version:1,currency:"USD",required_minor:null,reserved_minor:0,captured_minor:0,refunded_minor:0},
              items: body.items.map(item => ({ id: `remote-${item.external_item_id}`, external_item_id: item.external_item_id,
                model_id: item.model_id, model_version: item.model_version, source_variant_id: item.variant_id })) };
            remoteOrders.set(key,{body:init.body,order:remote});
            if(control.failAfterCreate){control.failAfterCreate=false;throw new Error("Printine response lost");}
            return Response.json({ data: remote });
          }
          if (path === "/v1/orders/remote-order") return Response.json({ data: remote });
          return Response.json({ data: {} });
        },
      };
      if (path === resolve("lib/server/auth.ts")) return {customerFromRequest:()=>null};
      if (path === resolve("lib/server/customization-drafts.ts")) return {customizationOwners:()=>[owner]};
      if (path === resolve("lib/server/easy-customization-context.ts")) return {
        easyCustomizationProduct: () => product,
        easyCustomizationContext: async (_p, _v, variant) => {
          control.contextReads++;
          if (control.offline) throw new Error("Printine offline");
          if (variant && !context.model.variants.some(v => v.id === variant)) throw new PrintineApiError("Selected variant unavailable",409);
          return { ...structuredClone(context), modelVariantId: variant ?? null };
        },
        easyAssetPath: (_product, paths, revision) => `/v1/design-products/work/customization-assets/${paths.join("/")}?revision=${revision}`,
      };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file,"utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop:true } }).outputText,file);
    return mod.exports;
  }
  load(resolve("lib/server/db.ts")).getDb = () => db;
  const artwork = load(resolve("lib/server/order-artworks.ts"));
  const snapshots = load(resolve("lib/server/easy-cart-snapshots.ts"));
  const prepare = load(resolve("lib/server/easy-order-designs.ts")).prepareEasyOrderDesigns;
  const orders = load(resolve("lib/server/demo-orders.ts"));
  const jobs=load(resolve("lib/server/checkout-fulfillment-jobs.ts"));
  const shipping = load(resolve("lib/server/shipping.ts"));
  const fulfillment = load(resolve("lib/server/printine-fulfillment.ts"));
  async function save({ upload = false, noVariant = false, text = "Buyer 修改 😀" } = {}) {
    const data = structuredClone(context.designReference.design_data);
    data.front.objects[1].text = text;
    if (upload) {
      db.prepare("INSERT INTO customization_images(id,owner_kind,owner_id,mime_type,file_name,bytes,created_at) VALUES(?,'guest','buyer','image/png','buyer-photo.png',?,1)").run(uploadedId,png);
      const photo = data.front.objects[2]; photo.src = photo.originSrc = `/api/store/customization-images/${uploadedId}`;
    }
    const snapshot = await snapshots.saveEasyCartSnapshot(owner,[owner],{ productId:"easy",variantId:"easy-variant",workId:"work",workRevision:4,modelId:"umbrella",modelVersion:3,
      viewId:"studio",modelVariantId:noVariant ? undefined : "umbrella-one",designData:data },"https://shop.invalid");
    await snapshots.saveEasyCartPreview(snapshot.id,[owner],png,"image/png");
    return { productId:"easy",variantId:"easy-variant",quantity:4,personalizationMode:"easy_customize",designSessionId:snapshot.id,designReference:"1" };
  }
  function full() {
    const id=`cd_${randomUUID()}`;
    db.prepare("INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at) VALUES(?,'guest','buyer','full','full-variant','shoe',2,'app','development','[]',?,2,1,1)")
      .run(id,JSON.stringify({print_areas:[{id:"shoe",name:"Shoe"}],design_data:{shoe:{objects:[{type:"text",text:"Full frozen vector"}]}}}));
    db.prepare("INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at) VALUES(?,2,'guest','buyer','full','full-variant','image/png',?,1)").run(id,png);
    return {productId:"full",variantId:"full-variant",quantity:1,personalizationMode:"full_custom",designSessionId:id,designReference:"2"};
  }
  function checkout(cart) {
    const destination={countryCode:"US",state:"NY",postal:"10001"};
    const quote=shipping.createShippingQuotes(cart,destination,db).options[0];
    return {cart,quoteId:quote.quoteId,email:"buyer@example.test",address:{firstName:"Test",lastName:"Buyer",country:"US",address1:"1 Test St",city:"New York",state:"NY",postal:"10001"},idempotencyKey:`idem_${randomUUID()}`,accessToken:`gst_${randomUUID()}`};
  }
  return {db,owner,calls,context,control,save,full,checkout,prepare,jobs,callbacks,remoteOrders,remoteDesigns,remoteManifests,remoteOriginals,orders,fulfillment,artwork,load,failAssets:()=>{failAssets=true;}};
}

function count(f, table) { return f.db.prepare(`SELECT count(*) n FROM ${table}`).get().n; }
const privateTables=["demo_order_item_designs","demo_order_item_checkout_images"];
function metadata(f,orderId) { return JSON.parse(f.db.prepare("SELECT items_json FROM demo_orders WHERE id=?").get(orderId).items_json); }
function noDesignFiles(value) {
  const text=JSON.stringify(value);assert.ok(!text.includes("design_data"));assert.ok(!text.includes("Buyer 修改"));assert.ok(!text.includes("Full frozen"));
}

test("mixed checkout is entirely local and stores private frozen inputs outside public order metadata", async t => {
  const f=fixture(t),easy=await f.save({upload:true}),input=f.checkout([f.full(),easy]);f.control.offline=true;f.control.contextReads=0;
  const prepared=await f.prepare(input.cart,[f.owner],"https://shop.invalid"),saved=f.orders.createDemoOrder(input,null,[f.owner],prepared);
  assert.deepEqual(f.calls,[]);assert.equal(f.control.contextReads,0);assert.equal(saved.order.items[1].variant,"Size: ONESIZE");
  assert.equal(saved.order.subtotal,271);assert.equal(saved.order.total,283);assert.ok(saved.order.items.every(item=>item.previewUrl));
  assert.equal(saved.order.fulfillmentPending,true);assert.equal(saved.order.fulfillmentStatus,"unfulfilled");
  const items=metadata(f,saved.order.id),design=items[1].designSnapshot;
  assert.deepEqual(saved.order.items.map(item => [item.productId,item.variantId,item.imageUrl]),
    [['full','full-variant','/api/store/printine-images/full'],['easy','easy-variant','/api/store/printine-images/easy']]);
  assert.equal(design.sourceVariantId,"umbrella-one");assert.equal(design.workRevision,4);assert.equal(design.modelVersion,3);
  assert.equal(design.designReference,undefined);assert.equal(design.designPending,true);assert.equal(design.designAsset,undefined);
  noDesignFiles(items);noDesignFiles(saved.order);assert.ok(!JSON.stringify(saved.order).includes("designSnapshot"));
  assert.equal(count(f,"demo_order_item_designs"),2);assert.equal(count(f,"demo_order_item_checkout_images"),1);assert.equal(count(f,"checkout_fulfillment_jobs"),1);
  const frozen=JSON.parse(f.db.prepare("SELECT design_reference_json FROM demo_order_item_designs WHERE order_id=? AND item_index=1").get(saved.order.id).design_reference_json);
  assert.equal(frozen.design_data.front.objects[1].text,"Buyer 修改 😀");assert.equal(frozen.print_areas[0].widthMm,200);
  assert.deepEqual(Buffer.from(f.db.prepare("SELECT bytes FROM demo_order_item_checkout_images WHERE order_id=? AND item_index=1").get(saved.order.id).bytes),png);
  for(const table of ["demo_order_item_artworks","demo_order_item_artwork_manifests"])assert.equal(count(f,table),0);
});

test("background archives frozen inputs after source deletion, submits manual funding and cleans only confirmed private copies", async t => {
  const f=fixture(t),easy=await f.save({upload:true}),input=f.checkout([f.full(),easy]);
  const saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner]));
  const staged=f.db.prepare("SELECT idempotency_key FROM printine_order_requests WHERE order_id=?").get(saved.order.id);
  f.db.exec("DELETE FROM customization_previews; DELETE FROM customization_drafts; DELETE FROM easy_customization_snapshots; DELETE FROM customization_images; UPDATE store_products SET status='draft'");
  await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs").get().state,"done");assert.equal(f.remoteOrders.size,1);
  const submittedCall=f.calls.find(call=>call.path==="/v1/orders"),submitted=JSON.parse(submittedCall.init.body);
  assert.equal(new Headers(submittedCall.init.headers).get("idempotency-key"),staged.idempotency_key);
  assert.equal(submitted.funding_mode,"manual");assert.equal(submitted.items.length,2);assert.equal(submitted.items[1].variant_id,"umbrella-one");
  const design=metadata(f,saved.order.id)[1].designSnapshot;
  assert.equal(design.designPending,undefined);assert.equal(design.designReference,undefined);assert.equal(design.designAsset.artwork_archive_required,true);
  assert.deepEqual(submitted.items[1].design_snapshot_reference,design.designAsset);assert.equal(submitted.items[1].design_snapshot,undefined);
  const archived=f.remoteDesigns.get(design.designAsset.design_sha256),manifest=f.remoteManifests.get(design.designAsset.design_sha256);
  assert.equal(archived.design_data.front.objects[1].text,"Buyer 修改 😀");assert.equal(archived.print_areas[0].widthMm,200);
  assert.equal(manifest.artworks.length,1);assert.equal(manifest.artworks[0].source_ids.length,2);assert.deepEqual(Buffer.from(f.remoteOriginals.get(manifest.artworks[0].sha256)),png);
  for(const table of privateTables)assert.equal(count(f,table),0);
  assert.equal(f.fulfillment.fulfillmentReceipt(saved.order.id).sourceAssetsArchived,true);assert.equal(f.fulfillment.fulfillmentReceipt(saved.order.id).receipt.funding.mode,"manual");
  assert.equal(f.orders.getDemoOrderForAdmin(saved.order.id).fulfillmentStatus,"unfulfilled");
  assert.ok(!f.calls.some(call=>/\/payments$/.test(call.path)),"dispatch does not pay");
  assert.ok(!f.calls.some(call=>/\/remote-order\/items\/.+\/(?:artwork-manifest|artworks\/)/.test(call.path)),"new requests use the pre-order private archive");
  assert.equal(f.orders.createDemoOrder(input,null,[f.owner]).order.id,saved.order.id);assert.equal(count(f,"demo_orders"),1);
  await f.fulfillment.syncFulfillment(saved.order.id);assert.equal(f.remoteOrders.size,1);noDesignFiles(f.orders.getDemoOrderForAdmin(saved.order.id));
});

test("local owner, source revision and specification failures cannot create an order or outbox", async t => {
  const f=fixture(t),line=await f.save();
  await assert.rejects(f.prepare([line],[{kind:"guest",id:"other"}]),/unavailable/);
  f.db.exec("UPDATE store_products SET source_version=5");await assert.rejects(f.prepare([line],[f.owner]),/unavailable/);
  f.db.exec("UPDATE store_products SET source_version=4; UPDATE easy_customization_snapshots SET model_variant_id=NULL");
  await assert.rejects(f.prepare([line],[f.owner]),/identity or integrity/);
  assert.equal(f.calls.length,0);for(const table of ["demo_orders","checkout_fulfillment_jobs",...privateTables])assert.equal(count(f,table),0);
});

test("unavailable approved images fail only in background and retain the accepted local order and retry inputs", async t => {
  const f=fixture(t),line=await f.save({upload:true}),input=f.checkout([line]);f.failAssets();
  const saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner]));assert.deepEqual(f.calls,[]);
  const original=f.db.prepare("SELECT idempotency_key,payload_json FROM printine_order_requests").get();
  await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  assert.equal(count(f,"demo_orders"),1);assert.equal(count(f,"demo_order_item_designs"),1);assert.equal(count(f,"demo_order_item_checkout_images"),1);
  assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs").get().state,"failed");assert.equal(f.remoteOrders.size,0);
  assert.equal(f.db.prepare("SELECT idempotency_key FROM printine_order_requests").get().idempotency_key,original.idempotency_key);
  assert.match(f.fulfillment.fulfillmentReceipt(saved.order.id).error,/unavailable/);noDesignFiles(f.orders.getDemoOrderForAdmin(saved.order.id));
});

test("snapshot integrity and transaction-time ownership recheck prevent stale preparations atomically", async t => {
  const f=fixture(t),line=await f.save(),input=f.checkout([line]),prepared=await f.prepare(input.cart,[f.owner]);
  f.db.prepare("UPDATE easy_customization_snapshots SET owner_id='other' WHERE id=?").run(line.designSessionId);
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),/changed or is unavailable/);
  for(const table of ["demo_orders","checkout_fulfillment_jobs",...privateTables])assert.equal(count(f,table),0);
  f.db.prepare("UPDATE easy_customization_snapshots SET owner_id='buyer',design_digest=? WHERE id=?").run("0".repeat(64),line.designSessionId);
  await assert.rejects(f.prepare([line],[f.owner]),/integrity check/);
});

test("missing customer originals abort local checkout and private-copy failure rolls back the entire order transaction", async t => {
  const f=fixture(t),line=await f.save({upload:true}),input=f.checkout([line]),prepared=await f.prepare(input.cart,[f.owner]);
  f.db.exec("DELETE FROM customization_images");await assert.rejects(f.prepare(input.cart,[f.owner]),/missing or is owned/);
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),/original artwork is unavailable/);
  for(const table of ["demo_orders","printine_order_requests","checkout_fulfillment_jobs",...privateTables])assert.equal(count(f,table),0);
  assert.deepEqual(f.calls,[]);
});

test("background Printine archive satisfies the real Fulfillment manifest/layout contract without a public Orders copy", async t => {
  const f=fixture(t),line=await f.save({upload:true}),input=f.checkout([line]);
  const saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner]));await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  const sha=metadata(f,saved.order.id)[0].designSnapshot.designAsset.design_sha256,manifest=f.remoteManifests.get(sha),reference=f.remoteDesigns.get(sha);
  const {factoryManifestSchema}=f.load(resolve("../printine-fulfillment-center/worker/factory-assets.ts"));assert.deepEqual(factoryManifestSchema.parse(manifest),manifest);
  const {faceRenderDocument}=f.load(resolve("../printine-fulfillment-center/worker/face-composite.ts"));
  const layout=faceRenderDocument(reference.design_data.front,manifest.artworks.map(asset=>({...asset,archived:true})),hash=>`/private/${hash}.png`);
  assert.equal(layout.objects[0].src,`/private/${manifest.artworks[0].sha256}.png`);assert.equal(layout.objects[2].src,layout.objects[0].src);
  assert.equal(layout.objects[1].text,"Buyer 修改 😀");assert.deepEqual(layout.workspaceMetadata,{width:1600,height:800});
  for(const table of privateTables)assert.equal(count(f,table),0);noDesignFiles(f.orders.getDemoOrderForAdmin(saved.order.id));
});

test("preparing multiple Easy cart designs performs no context or approved image requests",async t=>{
  const f=fixture(t),one=await f.save(),two=await f.save({text:"Another buyer design"});
  f.control.contextReads=0;f.control.offline=true;
  assert.equal((await f.prepare([one,two],[f.owner])).size,2);assert.equal(f.control.contextReads,0);assert.deepEqual(f.calls,[]);
});

test("a legacy snapshot's approved allowlist is fetched at its frozen revision only after local order acceptance",async t=>{
  const f=fixture(t),line=await f.save();
  const reference=JSON.parse(f.db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(line.designSessionId).design_reference_json);
  delete reference._easy_assets;
  f.db.prepare("UPDATE easy_customization_snapshots SET design_reference_json=?,design_digest=? WHERE id=?").run(JSON.stringify(reference),f.artwork.artworkDigest(reference),line.designSessionId);
  const input=f.checkout([line]),saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner]));
  assert.deepEqual(f.calls,[]);f.db.exec("DELETE FROM easy_customization_snapshots; UPDATE store_products SET status='draft'");
  await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  assert.equal(f.remoteOrders.size,1);assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs").get().state,"done");
  assert.deepEqual(f.calls.filter(call=>call.path.includes("/customization-context?")).map(call=>call.path),["/v1/design-products/work/customization-context?revision=4"]);
  for(const table of privateTables)assert.equal(count(f,table),0);
});

test("a lost Printine create response retains private inputs and retries the exact same idempotency key without a second order",async t=>{
  const f=fixture(t),line=await f.save({upload:true}),input=f.checkout([line]);
  const saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner]));f.control.failAfterCreate=true;
  await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);assert.equal(f.remoteOrders.size,1);
  const key=f.db.prepare("SELECT idempotency_key FROM printine_order_requests").get().idempotency_key;
  for(const table of privateTables)assert.ok(count(f,table)>0);
  f.jobs.resumeCheckoutFulfillment(saved.order.id);await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  assert.equal(f.remoteOrders.size,1);assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs").get().state,"done");
  const submits=f.calls.filter(call=>call.path==="/v1/orders");assert.equal(submits.length,2);
  assert.ok(submits.every(call=>new Headers(call.init.headers).get("idempotency-key")===key));assert.equal(submits[0].init.body,submits[1].init.body);
  for(const table of privateTables)assert.equal(count(f,table),0);
});

test("real Easy checkout archives the edited design before acceptance and fulfillment can resume after connectivity loss",async t=>{
  const f=fixture(t),line=await f.save({upload:true}),input=f.checkout([line]);f.control.offline=true;f.control.contextReads=0;
  const {NextRequest}=createRequire(import.meta.url)("next/server"),{POST}=f.load(resolve("app/api/store/orders/route.ts"));
  const send=()=>POST(new NextRequest("https://shop.invalid/api/store/orders",{method:"POST",headers:{"content-type":"application/json",origin:"https://shop.invalid","x-printine-request":"1"},body:JSON.stringify(input)}));
  const unavailable=await send();assert.equal(unavailable.status,503);assert.equal(count(f,"demo_orders"),0);assert.equal(f.callbacks.length,0);
  f.control.offline=false;f.calls.length=0;
  const response=await send();
  assert.equal(response.status,201);const saved=await response.json();assert.equal(f.control.contextReads,0);assert.equal(f.callbacks.length,1);
  assert.equal(count(f,"demo_orders"),1);assert.equal(count(f,"checkout_fulfillment_jobs"),1);assert.equal(f.remoteOrders.size,0);
  const seal = f.calls.find(call=>call.path.endsWith("/seal"));
  const sha=seal.path.split("/").at(-2);
  assert.equal(JSON.parse(seal.init.body).quantity,4);
  assert.equal(metadata(f,saved.order.id)[0].designSnapshot.preparationId,"pdp_11111111-1111-4111-8111-111111111111");
  assert.equal(f.remoteDesigns.get(sha).design_data.front.objects[1].text,"Buyer 修改 😀");
  assert.ok(f.remoteManifests.get(sha).artworks.length);assert.ok(f.remoteOriginals.size);
  assert.equal(f.calls[0].path,"/v1/design-products/work");
  assert.equal(f.calls.filter(call=>call.path==="/v1/design-products/work").length,2);
  noDesignFiles(saved.order);assert.ok(response.headers.get("Server-Timing").includes("prepare_designs"));
  const key=f.db.prepare("SELECT idempotency_key FROM printine_order_requests").get().idempotency_key;
  f.control.offline=true;await f.callbacks[0]();assert.equal(count(f,"demo_orders"),1);
  f.db.exec("DELETE FROM easy_customization_snapshots; DELETE FROM customization_images; UPDATE store_products SET status='draft'");
  const archiveCalls=f.calls.filter(call=>call.path.includes("/design-assets/")).length;
  f.control.offline=false;f.control.withdrawAfterArchive=true;f.jobs.resumeCheckoutFulfillment(saved.order.id);await f.jobs.runCheckoutFulfillmentJobs(saved.order.id);
  assert.equal(f.remoteOrders.size,1);assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs").get().state,"done");
  const production=JSON.parse(f.calls.find(call=>call.path==="/v1/orders").init.body).items[0];
  assert.equal(production.prepared_design_id,"pdp_11111111-1111-4111-8111-111111111111");
  assert.equal(production.design_revision,4);assert.equal(production.quantity,4);
  assert.equal(production.design_snapshot_reference,undefined);
  assert.equal(production.preview.base64,png.toString("base64"));
  assert.equal(f.db.prepare("SELECT idempotency_key FROM printine_order_requests").get().idempotency_key,key);
  assert.equal(f.calls.filter(call=>call.path.includes("/design-assets/")).length,archiveCalls);
  for(const table of privateTables)assert.equal(count(f,table),0);assert.ok(!f.calls.some(call=>/\/payments$/.test(call.path)));
});

test("a withdrawal during Easy archive prevents checkout acceptance at the final live check",async t=>{
  const f=fixture(t),line=await f.save(),input=f.checkout([line]);f.control.withdrawAfterArchive=true;
  const {NextRequest}=createRequire(import.meta.url)("next/server"),{POST}=f.load(resolve("app/api/store/orders/route.ts"));
  const response=await POST(new NextRequest("https://shop.invalid/api/store/orders",{method:"POST",headers:{"content-type":"application/json",origin:"https://shop.invalid","x-printine-request":"1"},body:JSON.stringify(input)}));
  assert.equal(response.status,404);assert.ok(f.remoteDesigns.size);assert.equal(f.remoteOrders.size,0);
  assert.equal(count(f,"demo_orders"),0);assert.equal(count(f,"checkout_fulfillment_jobs"),0);assert.equal(f.callbacks.length,0);
});


function largePreview(size = 800_000) { const bytes = Buffer.alloc(size); png.copy(bytes); return bytes; }
function replacePreview(f, line, bytes) {
  if (line.personalizationMode === "full_custom") f.db.prepare("UPDATE customization_previews SET bytes=? WHERE draft_id=?").run(bytes,line.designSessionId);
  else f.db.prepare("UPDATE easy_customization_snapshots SET bytes=? WHERE id=?").run(bytes,line.designSessionId);
}

test("large Full Custom and Easy previews gain owner-bound order thumbnails without changing the saved originals",async t=>{
  const f=fixture(t),lines=[f.full(),await f.save()],previews=f.load(resolve("lib/server/order-previews.ts"));
  const original=largePreview();for(const line of lines)replacePreview(f,line,original);
  const input=f.checkout(lines),prepared=await f.prepare(lines,[f.owner]);
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),error=>error.code==="CHECKOUT_PREVIEW_REQUIRED");
  assert.equal(count(f,"demo_orders"),0);assert.equal(count(f,"printine_order_requests"),0);
  for(const line of lines){
    const args=[line.personalizationMode,line.designSessionId,Number(line.designReference)];
    assert.throws(()=>previews.orderPreviewStatus(...args,[{kind:"guest",id:"other"}]),error=>error.status===404);
    const status=previews.orderPreviewStatus(...args,[f.owner]);assert.equal(status.ready,false);
    assert.equal(status.sourceSha256,createHash("sha256").update(original).digest("hex"));
    assert.throws(()=>previews.saveOrderPreview(...args,[f.owner],"0".repeat(64),png,"image/png"),/changed/);
    assert.throws(()=>previews.saveOrderPreview(...args,[{kind:"guest",id:"other"}],status.sourceSha256,png,"image/png"),error=>error.status===404);
    assert.throws(()=>previews.saveOrderPreview(...args,[f.owner],status.sourceSha256,largePreview(180_001),"image/png"),error=>error.status===422);
    assert.throws(()=>previews.saveOrderPreview(...args,[f.owner],status.sourceSha256,png,"image/webp"),error=>error.status===422);
    previews.saveOrderPreview(...args,[f.owner],status.sourceSha256,png,"image/png");
    assert.equal(previews.orderPreviewStatus(...args,[f.owner]).ready,true);
    // A second encoder cannot replace the already accepted immutable thumbnail.
    previews.saveOrderPreview(...args,[f.owner],status.sourceSha256,Buffer.concat([png,Buffer.from("different")]),"image/png");
  }
  f.control.offline=true;
  const saved=f.orders.createDemoOrder(input,null,[f.owner],prepared);
  const frozen=f.db.prepare("SELECT bytes FROM demo_order_item_previews WHERE order_id=? ORDER BY item_index").all(saved.order.id);
  assert.equal(frozen.length,2);for(const row of frozen)assert.deepEqual(Buffer.from(row.bytes),png);
  assert.deepEqual(Buffer.from(f.db.prepare("SELECT bytes FROM customization_previews WHERE draft_id=?").get(lines[0].designSessionId).bytes),original);
  assert.deepEqual(Buffer.from(f.db.prepare("SELECT bytes FROM easy_customization_snapshots WHERE id=?").get(lines[1].designSessionId).bytes),original);
  assert.deepEqual(f.calls,[]);noDesignFiles(saved.order);
  // An accepted idempotent replay needs neither original images nor thumbnail preparation.
  f.db.exec("DELETE FROM customization_previews;DELETE FROM easy_customization_snapshots");
  assert.equal(f.orders.createDemoOrder(input,null,[f.owner]).order.id,saved.order.id);
  assert.equal(count(f,"demo_orders"),1);
});

test("ten individually valid old previews recover from the aggregate request limit with bounded thumbnails",async t=>{
  const f=fixture(t),lines=Array.from({length:10},(_,index)=>{
    const line=f.full(),variant=`full-variant-${index}`;
    f.db.prepare("INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES(?,'full',?,'36',?,7100)").run(variant,`shoe-${index}`,`SKU-${index}`);
    f.db.prepare("UPDATE customization_drafts SET variant_id=? WHERE id=?").run(variant,line.designSessionId);
    f.db.prepare("UPDATE customization_previews SET variant_id=? WHERE draft_id=?").run(variant,line.designSessionId);
    return {...line,variantId:variant};
  }),previews=f.load(resolve("lib/server/order-previews.ts"));
  for(const line of lines)replacePreview(f,line,largePreview(500_000));
  const input=f.checkout(lines),prepared=await f.prepare(lines,[f.owner]);
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),error=>error.code==="CHECKOUT_PREVIEW_REQUIRED");
  assert.equal(count(f,"demo_orders"),0);
  for(const line of lines){const args=["full_custom",line.designSessionId,2,[f.owner]],status=previews.orderPreviewStatus(...args);previews.saveOrderPreview(...args,status.sourceSha256,largePreview(179_000),"image/png");}
  const saved=f.orders.createDemoOrder(input,null,[f.owner],prepared);
  const payload=f.db.prepare("SELECT payload_json FROM printine_order_requests WHERE order_id=?").get(saved.order.id).payload_json;
  assert.ok(Buffer.byteLength(payload)<3_000_000);assert.equal(JSON.parse(payload).items.length,10);assert.deepEqual(f.calls,[]);
});

test("checkout thumbnail route protects ownership, CSRF, MIME, source digest and actual streamed size",async t=>{
  const f=fixture(t),line=f.full(),previews=f.load(resolve("lib/server/order-previews.ts"));replacePreview(f,line,largePreview());
  const {NextRequest}=createRequire(import.meta.url)("next/server"),route=f.load(resolve("app/api/store/checkout/previews/[mode]/[id]/route.ts"));
  const url=`https://shop.invalid/api/store/checkout/previews/full_custom/${line.designSessionId}?revision=2`,context={params:Promise.resolve({mode:"full_custom",id:line.designSessionId})};
  const status=await route.GET(new NextRequest(url),context);assert.equal(status.status,200);assert.equal(status.headers.get("cache-control"),"private, no-store");assert.equal(status.headers.get("vary"),"Cookie");
  const {sourceSha256}=await status.json();
  const headers={origin:"https://shop.invalid","x-printine-request":"1","content-type":"image/png","x-printine-preview-source":sourceSha256};
  async function post(body=png,extra={}){return route.POST(new NextRequest(url,{method:"POST",headers:{...headers,...extra},body}),context);}
  assert.equal((await post(png,{origin:"https://other.invalid"})).status,403);
  assert.equal((await post(png,{"x-printine-request":""})).status,403);
  assert.equal((await post(png,{"content-length":"180001"})).status,413);
  const stream=new ReadableStream({start(controller){controller.enqueue(largePreview(100_000));controller.enqueue(largePreview(100_000));controller.close();}});
  const oversized=await route.POST(new NextRequest(url,{method:"POST",headers,body:stream,duplex:"half"}),context);assert.equal(oversized.status,413);
  assert.equal((await post(png,{"x-printine-preview-source":"0".repeat(64)})).status,409);
  assert.equal((await post(png,{"content-type":"image/webp"})).status,422);
  assert.equal((await route.GET(new NextRequest(url.replace("revision=2","revision=3")),context)).status,404);
  assert.equal(count(f,"customization_order_previews"),0);
  assert.equal((await post()).status,200);
  assert.equal(previews.orderPreviewStatus("full_custom",line.designSessionId,2,[f.owner]).ready,true);
  assert.deepEqual(f.calls,[]);
});

test("checkout route returns a structured recoverable error before accepting an oversized preview",async t=>{
  const f=fixture(t),line=f.full();replacePreview(f,line,largePreview());const input=f.checkout([line]);
  const {NextRequest}=createRequire(import.meta.url)("next/server"),{POST}=f.load(resolve("app/api/store/orders/route.ts"));
  const response=await POST(new NextRequest("https://shop.invalid/api/store/orders",{method:"POST",headers:{"content-type":"application/json",origin:"https://shop.invalid","x-printine-request":"1"},body:JSON.stringify(input)}));
  assert.equal(response.status,409);assert.equal((await response.json()).code,"CHECKOUT_PREVIEW_REQUIRED");
  assert.equal(count(f,"demo_orders"),0);assert.equal(f.callbacks.length,0);assert.deepEqual(f.calls,[]);
});
