import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server.js";
import { createModelVersionFixture } from "./helpers/model-version-fixture.mjs";
function fixture(t) { const f = createModelVersionFixture(t); f.updates = f.load(resolve("lib/server/model-updates.ts")); return f; }
function clone(f, id, changes = {}) {
  changes = { source_id:id+"-model", source_model_id:id+"-model", ...changes };
  f.state.response = async path => {
    const url=new URL(path,"https://api.test"), id=url.pathname.split("/")[3], version=Number(url.searchParams.get("version"))||f.state.latest;
    return Response.json({...f.state.versions[version],id,...(!url.pathname.endsWith("/manifest")?{publishedVersion:f.state.latest}:{})});
  };
  for (const [table, where, extra] of [["store_products", "id='product'", {id, slug:id, title:id, ...changes}], ["store_product_variants", "id='variant'", {id:id+"-variant", product_id:id, sku:id+"-sku"}]]) {
    const row={...f.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(),...extra}, keys=Object.keys(row);
    f.db.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(()=>"?").join(",")})`).run(...Object.values(row));
  }
}
const inputs = rows => rows.filter(row => row.plan && !row.plan.blockers.length && row.plan.latestVersion > row.plan.currentVersion).map(row => ({productId:row.productId,sourceId:row.sourceId,currentVersion:row.plan.currentVersion,latestVersion:row.plan.latestVersion,fingerprint:row.plan.fingerprint}));

test("cached reads and admin product lists perform no upstream work; published bindings are untouched", async t => {
  const f=fixture(t), before=f.products.getProduct("product");
  const empty=f.updates.modelUpdateStatuses([before]);assert.equal(empty.product.state,"unknown");assert.equal(f.state.requests.length,0);
  const result=await f.updates.checkModelUpdates(["product"]);assert.equal(result.updates.product.state,"available");assert.equal(result.updates.product.latestVersion,3);
  assert.deepEqual(f.state.requests,["/v1/models/model"]);assert.deepEqual(f.products.getProduct("product"),before);
  f.state.available=false;f.state.requests.length=0;
  assert.equal(f.updates.modelUpdateStatuses([before]).product.latestVersion,3);assert.equal(f.state.requests.length,0);
});

test("shared models coalesce across batches and fresh results, including force cooldown, are reused", async t => {
  const f=fixture(t);
  await Promise.all([f.updates.checkModelUpdates(["product","product"]),f.updates.checkModelUpdates(["product"])]);
  assert.deepEqual(f.state.requests,["/v1/models/model"]);
  await f.updates.checkModelUpdates(["product"],true);assert.equal(f.state.requests.length,1);
  f.db.exec("UPDATE admin_model_update_checks SET attempted_at=attempted_at-16000");
  await f.updates.checkModelUpdates(["product"],true);assert.equal(f.state.requests.length,2);
});

test("concurrency is capped at four unique models and results are checked without loading manifests", async t => {
  const f=fixture(t);for(let n=1;n<=10;n++)clone(f,"product-"+n,{source_id:"model-"+n});
  let active=0,peak=0;
  f.state.response=async path=>{active++;peak=Math.max(active,peak);await new Promise(r=>setTimeout(r,5));active--;return Response.json({id:path.split("/").at(-1),publishedVersion:3});};
  const ids=["product",...Array.from({length:10},(_,i)=>"product-"+(i+1))];
  const result=await f.updates.checkModelUpdates(ids);assert.equal(Object.keys(result.updates).length,11);assert.equal(peak,4);
  assert.ok(f.state.requests.every(path=>!path.includes("manifest")));
});

test("failed checks preserve the last known version and never mislabel an unchecked model as current", async t => {
  const f=fixture(t);await f.updates.checkModelUpdates(["product"]);f.db.exec("UPDATE admin_model_update_checks SET attempted_at=0");f.state.available=false;
  const result=await f.updates.checkModelUpdates(["product"],true);
  assert.equal(result.updates.product.latestVersion,3);assert.equal(result.updates.product.state,"available");assert.match(result.updates.product.error,/Could not check/);
  assert.equal(f.products.getProduct("product").sourceVersion,2);
  f.db.exec("DELETE FROM admin_model_update_checks");const failed=await f.updates.checkModelUpdates(["product"]);assert.equal(failed.updates.product.state,"error");assert.equal(failed.updates.product.latestVersion,null);
});

test("cached statuses are isolated by App and environment and bad responses never become successful checks", async t => {
  const f=fixture(t);await f.updates.checkModelUpdates(["product"]);
  f.state.connection.appId="another";f.state.requests.length=0;
  assert.equal(f.updates.modelUpdateStatuses([f.products.getProduct("product")]).product.latestVersion,null);
  await f.updates.checkModelUpdates(["product"],true);assert.equal(f.state.requests.length,0);
  f.state.connection.appId="app";f.db.exec("DELETE FROM admin_model_update_checks");f.state.response=async()=>Response.json({id:"wrong",publishedVersion:9});
  const result=await f.updates.checkModelUpdates(["product"]);assert.equal(result.updates.product.state,"error");assert.equal(result.updates.product.latestVersion,null);
});

test("review is read only; confirming keeps merchant data, old drafts, order bytes and repeatability", async t => {
  const f=fixture(t);f.state.versions[3].variants.push({id:"large",name:"Large",optionValues:{Size:"Large"}});
  const before=f.products.getProduct("product"),draft=f.db.prepare("SELECT * FROM customization_drafts").get(),order=f.db.prepare("SELECT * FROM demo_orders").get();
  const {reviews}=await f.updates.reviewModelUpdates(["product"]);assert.equal(f.products.getProduct("product").sourceVersion,2);
  const item=inputs(reviews);assert.equal((await f.updates.confirmModelUpdates(item)).items[0].outcome,"updated");
  const after=f.products.getProduct("product");assert.equal(after.sourceVersion,3);assert.equal(after.title,before.title);assert.equal(after.variants[0].sku,"MY-SKU");assert.equal(after.variants[0].priceCents,1000);
  const added=after.variants.find(v=>v.sourceVariantId==="large");assert.equal(added.status,"draft");assert.equal(added.priceCents,null);
  assert.deepEqual(f.db.prepare("SELECT * FROM customization_drafts").get(),draft);assert.deepEqual(f.db.prepare("SELECT * FROM demo_orders").get(),order);
  assert.equal((await f.updates.confirmModelUpdates(item)).items[0].outcome,"unchanged");assert.equal(f.products.getProduct("product").variants.length,2);
});

test("batch reviews deduplicate snapshots, exclude incompatible variants, and stale confirmations change nothing", async t => {
  const f=fixture(t);clone(f,"second");f.db.exec("UPDATE store_product_variants SET source_variant_id='removed' WHERE product_id='second'");
  const {reviews}=await f.updates.reviewModelUpdates(["product","second","product"]);
  assert.equal(reviews[1].plan.blockers.length,1);assert.equal(f.state.requests.filter(p=>p==="/v1/models/model/manifest?version=3").length,1);
  assert.equal(f.state.requests.filter(p=>p==="/v1/models/model").length,1);
  const item=inputs(reviews);assert.equal(item.length,1);f.state.versions[3].placements[0].widthMm=200;
  const result=await f.updates.confirmModelUpdates(item);assert.equal(result.items[0].outcome,"failed");assert.equal(f.products.getProduct("product").sourceVersion,2);assert.equal(f.products.getProduct("second").sourceVersion,2);
});

test("partial failure is scoped to its product and a source replacement cannot use a stale review", async t => {
  const f=fixture(t);clone(f,"second");const {reviews}=await f.updates.reviewModelUpdates(["product","second"]),items=inputs(reviews);
  f.db.exec("UPDATE store_products SET source_id='changed' WHERE id='second'");
  const result=await f.updates.confirmModelUpdates(items);assert.equal(result.items[0].outcome,"updated");assert.equal(result.items[1].outcome,"failed");assert.equal(f.products.getProduct("second").sourceVersion,2);
});

test("batch input is bounded, unique, and cannot confirm a forged or empty review", async t => {
  const f=fixture(t);
  for(const value of [[],null,["a".repeat(129)],Array(101).fill("product"),["bad/path"]])await assert.rejects(f.updates.checkModelUpdates(value),/Choose/);
  for(const value of [[],null,[{productId:"product",sourceId:"model",currentVersion:2,latestVersion:3,fingerprint:"bad"}]])await assert.rejects(f.updates.confirmModelUpdates(value));
  assert.equal(f.products.getProduct("product").sourceVersion,2);
});

test("new admin API enforces authentication, owner/admin role and CSRF before checks or upgrades", async t => {
  const f=fixture(t),route=f.load(resolve("app/api/admin/products/model-updates/route.ts"));
  for(const role of ["owner","admin","staff"]){f.db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',1,1)").run(role,role,role+"@example.invalid","unused",role);f.db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,1,?)").run(createHash("sha256").update(role).digest("hex"),role,Math.floor(Date.now()/1000)+3600);}
  const make=(role,action="check",origin="https://shop.test",marker="1")=>new NextRequest("https://shop.test/api/admin/products/model-updates",{method:"POST",headers:{cookie:"printine_admin_session="+role,origin,"x-printine-request":marker,"content-type":"application/json"},body:JSON.stringify({action,productIds:["product"]})});
  assert.equal((await route.GET(new NextRequest("https://shop.test/api/admin/products/model-updates"))).status,401);
  for(const action of ["check","review","confirm"]){assert.equal((await route.POST(make("staff",action))).status,403);assert.equal((await route.POST(make("owner",action,"https://evil.test"))).status,403);}
  const oldEnabled=process.env.PRINTINE_ADMIN_DEMO_ENABLED, oldSecret=process.env.PRINTINE_ADMIN_DEMO_SECRET;
  process.env.PRINTINE_ADMIN_DEMO_ENABLED="true";process.env.PRINTINE_ADMIN_DEMO_SECRET="isolated-model-updates-demo-secret-000000000";
  t.after(()=>{if(oldEnabled===undefined)delete process.env.PRINTINE_ADMIN_DEMO_ENABLED;else process.env.PRINTINE_ADMIN_DEMO_ENABLED=oldEnabled;if(oldSecret===undefined)delete process.env.PRINTINE_ADMIN_DEMO_SECRET;else process.env.PRINTINE_ADMIN_DEMO_SECRET=oldSecret;});
  const session=f.load(resolve("lib/server/admin-demo-session.ts")).createAdminDemoSession();
  const demo=make(session.token);assert.equal((await route.POST(demo)).status,403);
  assert.equal((await route.POST(make("owner","check","https://shop.test",""))).status,403);assert.equal(f.state.requests.length,0);
  assert.equal((await route.POST(make("owner"))).status,200);assert.equal(f.products.getProduct("product").sourceVersion,2);
  f.state.requests.length=0;const list=f.load(resolve("app/api/admin/products/route.ts"));const response=await list.GET(new NextRequest("https://shop.test/api/admin/products",{headers:{cookie:"printine_admin_session=owner"}}));assert.equal(response.status,200);assert.equal((await response.json()).modelUpdates.product.latestVersion,3);assert.equal(f.state.requests.length,0);
});


test("rate limiting pauses unchecked models instead of continuing to flood Printine", async t => {
 const f=fixture(t);for(let n=1;n<=12;n++)clone(f,"deferred-"+n);
 f.state.response=null;f.state.available=false;f.state.failureStatus=429;
 const ids=["product",...Array.from({length:12},(_,i)=>"deferred-"+(i+1))];
 const result=await f.updates.checkModelUpdates(ids,true);
 assert.ok(f.state.requests.length<=4);assert.ok(Object.values(result.updates).some(row=>row.needsCheck));
 assert.ok(Object.values(result.updates).every(row=>row.state!=="current"));
});

test("review and confirmation batches also stop on upstream rate limits", async t => {
 const f=fixture(t);for(let n=1;n<=9;n++)clone(f,"batch-"+n);
 const ids=["product",...Array.from({length:9},(_,i)=>"batch-"+(i+1))];
 const {reviews}=await f.updates.reviewModelUpdates(ids),approved=inputs(reviews);
 assert.equal(approved.length,10);
 f.state.requests.length=0;f.state.response=null;f.state.available=false;f.state.failureStatus=429;
 const confirmed=await f.updates.confirmModelUpdates(approved);
 assert.ok(f.state.requests.length<=4);assert.ok(confirmed.items.every(item=>item.outcome==="failed"));
 assert.ok(f.products.listProducts().every(product=>product.sourceVersion===2));
 f.state.requests.length=0;const failed=await f.updates.reviewModelUpdates(ids);
 assert.ok(f.state.requests.length<=4);assert.ok(failed.reviews.every(row=>row.error));
});
