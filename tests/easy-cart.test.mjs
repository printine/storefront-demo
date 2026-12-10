import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function fixture(t) {
  const db = new DatabaseSync(":memory:"); db.exec(readFileSync("db/schema.sql", "utf8")); t.after(() => db.close());
  db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('product','design_product','easy_customize','work',4,'model','app','development','Test','test','published',1,1)`).run();
  db.prepare(`INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('variant','product','Default','TEST',2600)`).run();
  db.prepare(`INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('customer','Test','Buyer','test@example.invalid',1,1)`).run();
  const owner = { kind: "guest", id: "owner" };
  const design = { front: { objects: [
    { id: "fixed", type: "image", src: "/api/store/easy-customization-assets/product/fixed.png?revision=4" },
    { id: "text", type: "text", text: "Name", left: 20, top: 20, width: 100, height: 60, scaleX: 1, scaleY: 1,
      customConfig: { maxCount: 20, enableColor: true } },
    { id: "photo", type: "image", src: "/api/store/easy-customization-assets/product/photo.png?revision=4", customConfig: { moveable: true } },
  ] }, empty: { objects: [] } };
  const context = { workId: "work", revision: 4, modelId: "model", modelVersion: 2, store: { productId: "product", variantId: "variant" },
    model: { variants: [] }, modelVariantId: null,
    capabilities: { editable: true }, customization: { background: true, fields: [
      { layer_id: "text", type: "text", placementId: "front", label: "Name", max_length: 20, permissions: { edit: true, color: true } },
      { layer_id: "photo", type: "image", placementId: "front", label: "Photo", permissions: { replace: true, move: true } },
    ] },
    printAreas: [{ id: "front", name: "Front", widthMm: 200, heightMm: 100 }],
    assets: [{ id: "fixed", url: design.front.objects[0].src, role: "artwork", mime: "image/png" },
      { id: "photo", url: design.front.objects[2].src, role: "image", mime: "image/png" }],
    designReference: { design_data: design, background_customized: { enable: true, palette: true } },
    previewViews: [{ viewId: "studio", renderId: 1 }], basePlate: { areas: [{ name: "front", width: 500, height: 500 }], renders: [] } };
  const product = { id: "product", sourceAppId: "app", sourceEnvironment: "development", sourceId: "work", sourceVersion: 4, sourceModelId: "model", variants: [{id: "variant", status: "active", priceCents: 2600}] };
  let contextReads = 0;
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file); cache.set(file, mod); const req = createRequire(file);
    mod.require = id => {
      if (!id.startsWith(".") && !id.startsWith("@/")) return req(id);
      const path = id.startsWith("@/") ? resolve(`${id.slice(2)}.ts`) : resolve(dirname(file), `${id}.ts`);
      if (path === resolve("lib/server/db.ts")) return { getDb: () => db };
      if (path === resolve("lib/server/customization-drafts.ts")) return {
        customizationOwner: () => owner,
        customizationOwners: request => request.headers.get("x-test-owner") === "other" ? [{kind:"guest",id:"other"}] : [owner],
        setCustomizationCookie: response => response.cookies.set("test-session", "owner", { httpOnly: true }),
      };
      if (path === resolve("lib/server/easy-customization-context.ts")) return { easyCustomizationContext: async (_product, _variant, modelVariantId) => {
        contextReads++;
        if (modelVariantId && !context.model.variants.some(variant => variant.id === modelVariantId)) throw new Error("Model specification unavailable");
        return { ...structuredClone(context), modelVariantId: modelVariantId ?? null };
      }, easyCustomizationProduct: () => product };
      if (path === resolve("lib/server/customization-previews.ts")) return { MAX_CUSTOMIZATION_PREVIEW_BYTES: 5 * 1024 * 1024, previewBytesForDraftRevision: () => null };
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file,"utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,file);
    return mod.exports;
  }
  const api = load(resolve("lib/server/easy-cart-snapshots.ts"));
  const validate = load(resolve("lib/server/easy-cart-design.ts")).validateEasyCartDesign;
  const body = data => ({ productId: "product", variantId: "variant", viewId: "studio", workId: "work", workRevision: 4, modelId: "model", modelVersion: 2, designData: data ?? structuredClone(design) });
  const png = new Uint8Array(40); png.set([137,80,78,71,13,10,26,10]);
  return { db, api, validate, context, design, owner, body, png, load, product, contextReads: () => contextReads };
}

test("snapshot keeps edited design immutable and deduplicates retries", async t => {
  const { db, api, owner, body, design } = fixture(t);
  const one = await api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid");
  assert.equal((await api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid")).id,one.id);
  const changed = structuredClone(design); changed.front.objects[1].text = "Buyer";
  const two = await api.saveEasyCartSnapshot(owner,[owner],body(changed),"https://shop.invalid");
  assert.notEqual(one.id,two.id);
  const saved = JSON.parse(db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(one.id).design_reference_json);
  assert.equal(saved.design_data.front.objects[1].text,"Name");
  assert.deepEqual(saved.design_data.empty.objects,[]);
  assert.equal(saved.print_areas[0].widthMm,200); assert.deepEqual(saved._easy_assets.map(asset => asset.id),["fixed","photo"]);
});

test("private preview requires current provenance, correct MIME and owner; upload is immutable", async t => {
  const { api, owner, body, png, context } = fixture(t);
  const snapshot = await api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid");
  assert.equal(api.validEasyCartSnapshot(snapshot.id,"product","variant",[owner]),false);
  await assert.rejects(api.saveEasyCartPreview(snapshot.id,[{kind:"guest",id:"other"}],png,"image/png"),/not found/);
  await assert.rejects(api.saveEasyCartPreview(snapshot.id,[owner],png,"image/webp"),/PNG or WebP/);
  await api.saveEasyCartPreview(snapshot.id,[owner],png,"image/png");
  await api.saveEasyCartPreview(snapshot.id,[owner],png,"image/png");
  assert.equal(api.validEasyCartSnapshot(snapshot.id,"product","variant",[owner]),true);
  assert.equal(api.readEasyCartPreview(snapshot.id,[{kind:"guest",id:"other"}]),null);
  const changed = png.slice(); changed[20] = 1;
  await assert.rejects(api.saveEasyCartPreview(snapshot.id,[owner],changed,"image/png"),/different preview/);
  context.revision++;
  await assert.rejects(api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid"),/design changed/);
});

test("approved rules protect fixed elements and attributes, text limits and image ownership", t => {
  const { validate, context, design, owner, db } = fixture(t);
  const check = value => validate(context,value,"https://shop.invalid",[owner],db);
  for (const mutate of [d=>d.front.objects[0].src="https://evil.invalid/a.png", d=>d.front.objects[1].customConfig.maxCount=999,
    d=>d.front.objects.push({type:"text",text:"new"}), d=>d.front.objects[1].text="x".repeat(21), d=>d.front.width=999,
    d=>Object.assign(d.front.objects[1], { text: "Valid text", angle: 30 }),
    d=>Object.assign(d.front.objects[1], { text: "Valid text", left: 300 }),
    d=>Object.assign(d.front.objects[1], { text: "Valid text", fontFamily: "Unapproved" }),
    d=>d.front.objects[2].src="/api/store/customization-images/11111111-1111-4111-8111-111111111111"]) {
    const data = structuredClone(design); mutate(data); assert.throws(()=>check(data));
  }
  db.prepare(`INSERT INTO customization_images(id,owner_kind,owner_id,mime_type,file_name,bytes,created_at) VALUES(?, 'guest','owner','image/png','photo.png',?,1)`)
    .run("11111111-1111-4111-8111-111111111111",new Uint8Array(40));
  const data = structuredClone(design); const source="https://shop.invalid/api/store/customization-images/11111111-1111-4111-8111-111111111111";
  Object.assign(data.front.objects[2],{src:source,originSrc:source,fullSizeSrc:source,left:30}); data.front.color="#123456";
  assert.match(check(data).front.objects[2].src,/^\/api\/store\//);
  context.customization.fields[0].permissions.edit = false;
  const lockedText = structuredClone(design); lockedText.front.objects[1].text = "Edited";
  assert.throws(()=>check(lockedText),/fixed/);
  lockedText.front.objects[1].text = "Name";lockedText.front.objects[1].fill = "#aabbcc";
  assert.equal(check(lockedText).front.objects[1].fill,"#aabbcc");
});

test("the pinned storefront renderer's rotated fixed-box text edit preserves its locked position", t => {
  const { validate, context, design, owner, db } = fixture(t);
  const original = design.front.objects[1];
  Object.assign(original, { originX: "center", originY: "center", angle: 45, strokeWidth: 0 });
  Object.assign(original.customConfig, { originalWidth: 100, originalHeight: 60 });
  const edited = structuredClone(design);
  const fit = 60 / (150 * Math.cos(Math.PI / 4) + 60 * Math.sin(Math.PI / 4));
  Object.assign(edited.front.objects[1], { text: "A longer name", width: 150, scaleX: fit, scaleY: fit,
    __semiTargetInfo: { width: 100, height: 60, centerX: 20, centerY: 20, signX: 1, signY: 1 } });
  const check = value => validate(context,value,"https://shop.invalid",[owner],db);
  assert.equal(check(edited).front.objects[1].text,"A longer name");
  edited.front.objects[1].scaleX = 1;
  assert.throws(()=>check(edited),/locked text scale/);
});

test("synced original differences remain valid, but changed values must match all targets", t => {
  const { validate, context, design, owner, db }=fixture(t);
  design.front.objects[1].customConfig.syncKey="name";
  design.empty.objects=[{id:"second",type:"text",text:"Different initial",customConfig:{syncKey:"name"}}];
  const check=d=>validate(context,d,"https://shop.invalid",[owner],db);
  check(structuredClone(design)); const data=structuredClone(design); data.front.objects[1].text="Alice";
  check(data); // Fabric sync metadata does not unlock the second layer.
  data.empty.objects[0].text="Alice"; assert.throws(()=>check(data),/fixed/);
  data.empty.objects[0].text="Different initial";
  context.customization.fields.push({ ...context.customization.fields[0], layer_id: "second", placementId: "empty" });
  assert.throws(()=>check(data),/Synchronized/); data.empty.objects[0].text="Alice"; check(data);
});

test("Easy cart supports checkout parsing, account merge and quantity", async t => {
  const { api, owner, body, png, load, db }=fixture(t);
  const snapshot=await api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid"); await api.saveEasyCartPreview(snapshot.id,[owner],png,"image/png");
  const line={productId:"product",variantId:"variant",quantity:1,personalizationMode:"easy_customize",designSessionId:snapshot.id,designReference:"1"};
  const {parseCart}=load(resolve("lib/server/shipping.ts"));
  assert.equal(parseCart([line],db,false),null); assert.equal(parseCart([line],db)[0].designSessionId,snapshot.id);
  assert.equal(parseCart([{...line,designReference:"2"}],db,true),null);
  const {mutateCustomerCart}=load(resolve("lib/server/customer-cart.ts"));
  const mutation=()=>`cm_${crypto.randomUUID()}`;
  const cart=mutateCustomerCart("customer",{action:"merge",mutationId:mutation(),lines:[line]},[owner],db);
  assert.equal(cart[0].personalizationMode,"easy_customize"); assert.equal(cart[0].previewUrl,snapshot.previewUrl);
  assert.equal(api.validEasyCartSnapshot(snapshot.id,"product","variant",[owner]),false);
  const customer={kind:"customer",id:"customer"};
  assert.equal(api.validEasyCartSnapshot(snapshot.id,"product","variant",[customer]),true);
  const request={action:"add",mutationId:mutation(),line,incrementExisting:true};
  assert.equal(mutateCustomerCart("customer",request,[customer],db)[0].quantity,2);
  assert.equal(mutateCustomerCart("customer",request,[customer],db)[0].quantity,2);
  db.prepare("UPDATE store_products SET source_version=5 WHERE id='product'").run();
  assert.equal(api.validEasyCartSnapshot(snapshot.id,"product","variant",[customer]),false);
});

test("Ready to Buy products use the ordinary cart path without design metadata", t => {
  const { load, db } = fixture(t);
  db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_model_id,source_app_id,source_environment,title,slug,status,created_at,updated_at)
    VALUES('ready','design_product','ready_to_buy','ready-work',1,'model','app','development','Ready product','ready-product','published',1,1)`).run();
  db.prepare(`INSERT INTO store_product_variants(id,product_id,title,sku,price_cents) VALUES('ready-variant','ready','Default','READY',3000)`).run();
  const line = { productId: "ready", variantId: "ready-variant", quantity: 2 };
  const { parseCart } = load(resolve("lib/server/shipping.ts"));
  assert.deepEqual(parseCart([line], db), [line]);
  assert.equal(parseCart([{ ...line, personalizationMode: "easy_customize", designSessionId: `ec_${crypto.randomUUID()}`, designReference: "1" }], db, true), null);
  assert.equal(parseCart([line, line], db), null);
  const { mutateCustomerCart } = load(resolve("lib/server/customer-cart.ts"));
  const cart = mutateCustomerCart("customer", { action: "add", mutationId: `cm_${crypto.randomUUID()}`, line }, [], db);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 2);
  assert.equal(cart[0].personalizationMode, undefined);
});

test("local routes enforce mutation origin, return session cookie and keep previews private", async t => {
  const {load,body,png}=fixture(t);
  const {NextRequest}=createRequire(import.meta.url)("next/server");
  const route=load(resolve("app/api/store/easy-customizations/route.ts"));
  const request=(url,data,extra={})=>new NextRequest(`https://shop.invalid${url}`,{method:"POST",body:data,
    headers:{"content-type":"application/json","x-printine-request":"1",origin:"https://shop.invalid",...extra}});
  assert.equal((await route.POST(request("/api/store/easy-customizations",JSON.stringify(body()),{origin:"https://other.invalid"}))).status,403);
  const response=await route.POST(request("/api/store/easy-customizations",JSON.stringify(body())));
  assert.equal(response.status,201); assert.match(response.headers.get("set-cookie"),/HttpOnly/);
  const saved=await response.json();
  const preview=load(resolve("app/api/store/easy-customizations/[id]/preview/route.ts"));
  const params={params:Promise.resolve({id:saved.id})};
  assert.equal((await preview.GET(new NextRequest(`https://shop.invalid${saved.previewUrl}`),params)).status,404);
  assert.equal((await preview.POST(request(saved.previewUrl,png,{"content-type":"image/png"}),params)).status,201);
  const image=await preview.GET(new NextRequest(`https://shop.invalid${saved.previewUrl}`),params);
  assert.equal(image.status,200); assert.equal(image.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
  assert.equal((await preview.GET(new NextRequest(`https://shop.invalid${saved.previewUrl}`,{headers:{"x-test-owner":"other"}}),params)).status,404);
});

test("selected Model specification is validated, frozen separately, and retained after account merge", async t => {
  const {api,context,owner,body,png,load,db}=fixture(t);
  context.model.variants=[{id:"small",name:"Small",optionValues:{Size:"S"}},{id:"large",name:"Large",optionValues:{Size:"L"}}];
  await assert.rejects(api.saveEasyCartSnapshot(owner,[owner],body(),"https://shop.invalid"),/Choose an available/);
  await assert.rejects(api.saveEasyCartSnapshot(owner,[owner],{...body(),modelVariantId:"fake"},"https://shop.invalid"),/unavailable/);
  const save=id=>api.saveEasyCartSnapshot(owner,[owner],{...body(),modelVariantId:id},"https://shop.invalid");
  const small=await save("small"), large=await save("large"); assert.notEqual(small.id,large.id);
  assert.equal(small.specificationTitle,"Size: S"); assert.equal(large.specificationTitle,"Size: L");
  const frozen=JSON.parse(db.prepare("SELECT design_reference_json FROM easy_customization_snapshots WHERE id=?").get(large.id).design_reference_json);
  assert.equal(frozen.modelVariantId,"large"); assert.deepEqual(frozen.optionValues,{Size:"L"});
  await api.saveEasyCartPreview(large.id,[owner],png,"image/png");
  const {mutateCustomerCart}=load(resolve("lib/server/customer-cart.ts"));
  const line={productId:"product",variantId:"variant",quantity:1,personalizationMode:"easy_customize",designSessionId:large.id,designReference:"1",specificationTitle:"FORGED"};
  const result=mutateCustomerCart("customer",{action:"merge",mutationId:`cm_${crypto.randomUUID()}`,lines:[line]},[owner],db);
  assert.equal(result[0].specificationTitle,"Size: L");
});


test("display preview reuses the validated snapshot and rejects changed local provenance without another template request", async t => {
  const f = fixture(t);
  const saved = await f.api.saveEasyCartSnapshot(f.owner,[f.owner],f.body(),"https://shop.invalid");
  assert.equal(f.contextReads(),1);
  await f.api.saveEasyCartPreview(saved.id,[f.owner],f.png,"image/png");
  assert.equal(f.contextReads(),1);
  for (const key of ["sourceAppId","sourceEnvironment","sourceId","sourceVersion","sourceModelId"]) {
    const original = f.product[key]; f.product[key] = "changed";
    await assert.rejects(f.api.saveEasyCartPreview(saved.id,[f.owner],f.png,"image/png"),/design changed/);
    f.product[key] = original;
  }
  f.product.variants[0].status="inactive";
  await assert.rejects(f.api.saveEasyCartPreview(saved.id,[f.owner],f.png,"image/png"),/design changed/);
});
