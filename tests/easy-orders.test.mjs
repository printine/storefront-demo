import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  const control={active:0,peak:0,gate:null,contextReads:0};
  class PrintineApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const req = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return req(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/printine.ts")) return {
        PrintineApiError, connectionStatus: () => ({ connected: true, appId: "app", environment: "development" }),
        verifySavedConnection: async () => ({ appId: "app", environment: "development", scopes: ["orders:write", "orders:read"] }),
        printineRequest: async (path, init = {}) => {
          calls.push({ path, init });
          if (path.includes("/customization-assets/")) {
            control.active++; control.peak=Math.max(control.peak,control.active);
            try { if(control.gate) await control.gate; return new Response(failAssets ? "missing" : png, { status: failAssets ? 404 : 200, headers: { "content-type": "image/png" } }); }
            finally { control.active--; }
          }
          if (path === "/v1/orders") {
            const body = JSON.parse(init.body);
            remote = { id: "remote-order", app_id: "app", environment: "development", status: "created", order_version: 1, external_order_id: body.external_order_id,
              items: body.items.map(item => ({ id: `remote-${item.external_item_id}`, external_item_id: item.external_item_id,
                model_id: item.model_id, model_version: item.model_version, source_variant_id: item.variant_id })) };
            return Response.json({ data: remote });
          }
          if (path === "/v1/orders/remote-order") return Response.json({ data: remote });
          return Response.json({ data: {} });
        },
      };
      if (path === resolve("lib/server/easy-customization-context.ts")) return {
        easyCustomizationProduct: () => product,
        easyCustomizationContext: async (_p, _v, variant) => {
          control.contextReads++;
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
      .run(id,JSON.stringify({print_areas:[{id:"shoe",name:"Shoe"}],design_data:{shoe:{objects:[{type:"text",text:"Full"}]}}}));
    db.prepare("INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at) VALUES(?,2,'guest','buyer','full','full-variant','image/png',?,1)").run(id,png);
    return {productId:"full",variantId:"full-variant",quantity:1,personalizationMode:"full_custom",designSessionId:id,designReference:"2"};
  }
  function checkout(cart) {
    const destination={countryCode:"US",state:"NY",postal:"10001"};
    const quote=shipping.createShippingQuotes(cart,destination,db).options[0];
    return {cart,quoteId:quote.quoteId,email:"buyer@example.test",address:{firstName:"Test",lastName:"Buyer",country:"US",address1:"1 Test St",city:"New York",state:"NY",postal:"10001"},idempotencyKey:`idem_${randomUUID()}`,accessToken:`gst_${randomUUID()}`};
  }
  return {db,owner,calls,context,control,save,full,checkout,prepare,orders,fulfillment,artwork,load,failAssets:()=>{failAssets=true;}};
}

test("mixed Full Custom and Easy checkout freezes prices, chosen variant, edits, preview and downloadable assets", async t => {
  const f=fixture(t), easy=await f.save({upload:true}), input=f.checkout([f.full(),easy]);
  const raw=f.db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(easy.designSessionId).design_reference_json;
  const prepared=await f.prepare(input.cart,[f.owner],"https://shop.invalid");
  const saved=f.orders.createDemoOrder(input,null,[f.owner],prepared);
  assert.equal(saved.order.items[1].personalizationMode,"easy_customize"); assert.equal(saved.order.items[1].variant,"Size: ONESIZE");
  assert.equal(saved.order.subtotal,271); assert.equal(saved.order.total,283);
  assert.ok(saved.order.items.every(item=>item.previewUrl));
  const items=JSON.parse(f.db.prepare("SELECT items_json FROM demo_orders WHERE id=?").get(saved.order.id).items_json);
  const design=items[1].designSnapshot;
  assert.equal(design.sourceVariantId,"umbrella-one"); assert.equal(design.workRevision,4); assert.equal(design.modelVersion,3);
  assert.equal(design.designReference.design_data.front.objects[1].text,"Buyer 修改 😀");
  assert.equal(design.designReference.print_areas[0].widthMm,200);
  assert.equal(design.designReference.print_areas[0].maskAssetId,"front-mask");
  assert.equal(f.db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(easy.designSessionId).design_reference_json,raw);
  const manifest=f.artwork.ensureFrozenOrderArtworks(saved.order.id,1);
  assert.equal(manifest.faces[0].width_mm,200); assert.equal(manifest.faces[0].height_mm,100);
  assert.equal(manifest.design_sha256,f.artwork.artworkDigest(design.designReference));
  assert.equal(manifest.artworks.length,1,"identical bytes from approved and uploaded images deduplicate");
  assert.equal(manifest.artworks[0].source_ids.length,2);
  const archived=f.db.prepare("SELECT bytes FROM demo_order_item_artworks WHERE order_id=? AND item_index=1").get(saved.order.id).bytes;
  assert.deepEqual(Buffer.from(archived),png);
  await f.fulfillment.submitFulfillment(saved.order.id);
  const submitted=JSON.parse(f.calls.find(call=>call.path==="/v1/orders").init.body);
  assert.equal(submitted.items.length,2); assert.equal(submitted.items[1].variant_id,"umbrella-one");
  assert.deepEqual(submitted.items[1].design_snapshot,design.designReference);
  assert.ok(f.calls.some(call=>call.path==="/v1/orders/remote-order/items/remote-1/artwork-manifest"));
  assert.ok(f.calls.some(call=>call.path.includes("/remote-1/artworks/")));
  assert.equal(f.fulfillment.fulfillmentReceipt(saved.order.id).sourceAssetsArchived,true);
  f.db.exec("DELETE FROM easy_customization_snapshots; DELETE FROM customization_images; UPDATE store_products SET status='draft'");
  assert.equal(f.orders.createDemoOrder(input,null,[f.owner]).order.id,saved.order.id);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM demo_orders").get().n,1);
  assert.deepEqual(Buffer.from(f.db.prepare("SELECT bytes FROM demo_order_item_artworks WHERE order_id=? AND item_index=1").get(saved.order.id).bytes),png);
});

test("wrong owner, retired work, missing specification and changed approved model cannot prepare an order", async t => {
  const f=fixture(t), line=await f.save();
  await assert.rejects(f.prepare([line],[{kind:"guest",id:"other"}],"https://shop.invalid"),/unavailable/);
  f.context.modelVersion=4;
  await assert.rejects(f.prepare([line],[f.owner],"https://shop.invalid"),/changed/);
  f.context.modelVersion=3;
  f.db.prepare("UPDATE easy_customization_snapshots SET model_variant_id=NULL WHERE id=?").run(line.designSessionId);
  await assert.rejects(f.prepare([line],[f.owner],"https://shop.invalid"),/specification changed/);
  assert.equal(f.calls.length,0); assert.equal(f.db.prepare("SELECT count(*) AS n FROM demo_orders").get().n,0);
});

test("unavailable approved assets fail before any order or private artwork is written", async t => {
  const f=fixture(t), line=await f.save(); f.failAssets();
  await assert.rejects(f.prepare([line],[f.owner],"https://shop.invalid"),/unavailable/);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM demo_order_item_artworks").get().n,0);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM demo_orders").get().n,0);
});

test("snapshot integrity and transaction-time ownership recheck prevent stale preparations", async t => {
  const f=fixture(t), line=await f.save(), input=f.checkout([line]);
  const prepared=await f.prepare(input.cart,[f.owner],"https://shop.invalid");
  f.db.prepare("UPDATE easy_customization_snapshots SET owner_id='other' WHERE id=?").run(line.designSessionId);
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),/changed or is unavailable/);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM demo_orders").get().n,0);
  f.db.prepare("UPDATE easy_customization_snapshots SET owner_id='buyer',design_digest=? WHERE id=?").run("0".repeat(64),line.designSessionId);
  await assert.rejects(f.prepare([line],[f.owner],"https://shop.invalid"),/integrity check/);
});

test("missing customer originals roll back the order and already-frozen approved assets", async t => {
  const f=fixture(t), line=await f.save({upload:true}), input=f.checkout([line]);
  const prepared=await f.prepare(input.cart,[f.owner],"https://shop.invalid");
  f.db.exec("DELETE FROM customization_images");
  assert.throws(()=>f.orders.createDemoOrder(input,null,[f.owner],prepared),/missing or not owned/);
  for(const table of ["demo_orders","demo_order_item_artworks","demo_order_item_artwork_manifests","printine_order_requests"])
    assert.equal(f.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,0);
});

test("the frozen Easy artwork manifest and layout satisfy the actual Fulfillment Center download contract", async t => {
  const f=fixture(t), line=await f.save({upload:true}), input=f.checkout([line]);
  const saved=f.orders.createDemoOrder(input,null,[f.owner],await f.prepare(input.cart,[f.owner],"https://shop.invalid"));
  const manifest=f.artwork.ensureFrozenOrderArtworks(saved.order.id,0);
  const {factoryManifestSchema}=f.load(resolve("../printine-fulfillment-center/worker/factory-assets.ts"));
  assert.deepEqual(factoryManifestSchema.parse(manifest),manifest);
  const {faceRenderDocument}=f.load(resolve("../printine-fulfillment-center/worker/face-composite.ts"));
  const reference=JSON.parse(f.db.prepare("SELECT items_json FROM demo_orders WHERE id=?").get(saved.order.id).items_json)[0].designSnapshot.designReference;
  const layout=faceRenderDocument(reference.design_data.front,manifest.artworks.map(asset=>({...asset,archived:true})),hash=>`/private/${hash}.png`);
  assert.equal(layout.objects[0].src,`/private/${manifest.artworks[0].sha256}.png`);
  assert.equal(layout.objects[2].src,layout.objects[0].src);
  assert.equal(layout.objects[1].text,"Buyer 修改 😀");
  assert.deepEqual(layout.workspaceMetadata,{width:1600,height:800});
});


test("approved image reads overlap up to three and deduplicate templates and sources across cart designs",async t=>{
  const f=fixture(t);
  for(let i=2;i<=4;i++) {
    const url=`/api/store/easy-customization-assets/easy/asset${i}.png?revision=4`;
    f.context.assets.push({id:`asset${i}.png`,url,role:"image",mime:"image/png"});
    f.context.designReference.design_data.front.objects.push({id:`image-${i}`,type:"image",src:url});
  }
  const one=await f.save(),two=await f.save({text:"Another buyer design"});
  let release;f.control.gate=new Promise(resolve=>{release=resolve;});
  f.control.contextReads=0;
  const preparing=f.prepare([one,two],[f.owner],"https://shop.invalid");
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.control.active,3,"network reads overlap before any response is released");
  release();const prepared=await preparing;
  assert.equal(prepared.size,2);assert.equal(f.control.peak,3);
  assert.equal(f.control.contextReads,1);
  assert.equal(f.calls.filter(call=>call.path.includes("customization-assets")).length,4);
});
