import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createModelVersionFixture } from "./helpers/model-version-fixture.mjs";

function fixture(t) {
  const f = createModelVersionFixture(t);
  f.db.exec("UPDATE store_products SET status='draft'");
  const queryModule = f.load(resolve("lib/server/store-product-list.ts"));
  const route = f.load(resolve("app/api/store/products/route.ts"));
  const cart = f.load(resolve("app/api/store/cart-products/route.ts"));
  function add(id, { title=id, price=1000, updated=1, status="published", kind="manual", mode="standard", app="app", environment="development" } = {}) {
    f.db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,1,?)`).run(id,kind,mode,kind==="manual"?null:`api-${id}`,kind==="manual"?null:1,kind==="manual"?null:app,kind==="manual"?null:environment,title,`slug-${id}`,status,updated);
    f.db.prepare(`INSERT INTO store_product_variants(id,product_id,title,sku,price_cents,status)
      VALUES(?,?,? ,?,?,'active')`).run(`v-${id}`,id,`Variant ${id}`,`SKU-${id}`,price);
  }
  const get = async (query="", endpoint=route) => {
    const response = await endpoint.GET(new Request(`https://shop.test/api/store/products${query?`?${query}`:""}`));
    return { response, data: await response.json() };
  };
  return { ...f, ...queryModule, add, get, cart };
}

test("default pagination counts all matching products but hydrates only 24 and uses stable tie ordering", async t => {
  const f = fixture(t);
  for (let i=0;i<55;i++) f.add(`p${String(i).padStart(2,"0")}`);
  const hydrated=[];
  const original=f.products.getProductsByIds;
  f.products.getProductsByIds=ids=>{hydrated.push([...ids]);return original(ids);};
  const {response,data}=await f.get();
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.deepEqual({...data,products:undefined},{products:undefined,page:1,pageSize:24,total:55,totalPages:3,hasMore:true});
  assert.equal(data.products.length,24);
  assert.equal(data.products[0].id,"p54");
  assert.deepEqual(hydrated,[data.products.map(p=>p.id)]);
  const second=(await f.get("page=2")).data;
  const third=(await f.get("page=3")).data;
  assert.equal(second.products.length,24);
  assert.equal(third.products.length,7);
  assert.equal(third.hasMore,false);
  assert.equal(new Set([...data.products,...second.products,...third.products].map(p=>p.id)).size,55);
  const outside=(await f.get("page=99")).data;
  assert.equal(outside.page,99);assert.deepEqual(outside.products,[]);assert.equal(outside.hasMore,false);
  assert.deepEqual(f.state.requests,[]);
});

test("price, mode and search filters are applied before totals and pagination", async t => {
  const f=fixture(t);
  for(let i=0;i<8;i++)f.add(`m${i}`,{title:`Canvas ${i}`,price:1000+i*100,updated:i});
  f.add("easy",{title:"Canvas design",price:1200,kind:"design_product",mode:"easy_customize"});
  const data=(await f.get("q=canvas&type=standard&min=11&max=15&sort=price-asc&pageSize=2&page=2")).data;
  assert.equal(data.total,5);assert.equal(data.totalPages,3);assert.equal(data.hasMore,true);
  assert.deepEqual(data.products.map(p=>p.id),["m3","m4"]);
  assert.deepEqual((await f.get("type=easy_customize")).data.products.map(p=>p.id),["easy"]);
  assert.deepEqual((await f.get("q=SKU-m7")).data.products.map(p=>p.id),["m7"]);
  assert.deepEqual((await f.get("q=slug-m6")).data.products.map(p=>p.id),["m6"]);
});

test("price limits use exact USD cents, inclusive bounds and minimum active variant price", async t => {
  const f=fixture(t);
  f.add("low",{price:1000});f.add("edge",{price:1001});f.add("high",{price:1002});
  f.db.exec("INSERT INTO store_product_variants(id,product_id,title,sku,price_cents,status) VALUES('extra','edge','Extra','EXTRA',4000,'active')");
  const {data}=await f.get("min=10.01&max=10.01");
  assert.deepEqual(data.products.map(p=>p.id),["edge"]);assert.equal(data.products[0].priceCents,1001);
  assert.equal(data.products[0].activeVariantCount,2);
  f.add("free",{price:0});
  assert.deepEqual((await f.get("max=0")).data.products.map(p=>p.id),["free"]);
});

test("categories accept ID, slug or name, include active descendants and intersect collections", async t => {
  const f=fixture(t);
  f.add("tee");f.add("mug");f.add("hidden");
  f.db.exec(`INSERT INTO catalog_categories(id,name,slug,parent_id,status,created_at,updated_at) VALUES
    ('root','Clothing','clothes',NULL,'active',1,1),('child','Shirts','tees','root','active',1,1),
    ('deep','Tees','deep','child','active',1,1),('hidden-cat','Hidden','hidden','root','hidden',1,1);
    INSERT INTO catalog_category_products VALUES('deep','tee'),('hidden-cat','hidden');
    INSERT INTO catalog_collections(id,name,slug,status,created_at,updated_at) VALUES('gifts','Gift ideas','gift-ideas','active',1,1),('secret','Secret','secret','hidden',1,1);
    INSERT INTO catalog_collection_products VALUES('gifts','tee'),('gifts','mug'),('secret','tee');`);
  for(const category of ["root","clothes","Clothing"]) {
    for(const collection of ["gifts","gift-ideas","Gift ideas"]) {
      const {data}=await f.get(new URLSearchParams({category,collection}).toString());
      assert.deepEqual(data.products.map(p=>p.id),["tee"]);assert.equal(data.total,1);
    }
  }
  for(const query of ["category=missing","collection=missing","category=hidden-cat","collection=secret"])
    assert.equal((await f.get(query)).data.total,0);
  // UNION deduplicates a corrupted cycle rather than recursing indefinitely.
  f.db.exec("UPDATE catalog_categories SET parent_id='deep' WHERE id='root'");
  assert.equal((await f.get("category=root")).data.total,1);
});

test("sorting is deterministic for equal prices and uses published timestamps", async t => {
  const f=fixture(t);
  f.add("a",{price:2000,updated:2});f.add("b",{price:2000,updated:2});f.add("c",{price:1000,updated:1});
  for(const sort of ["featured","newest","price-desc"])
    assert.deepEqual((await f.get(`sort=${sort}`)).data.products.map(p=>p.id),["b","a","c"]);
  assert.deepEqual((await f.get("sort=price-asc")).data.products.map(p=>p.id),["c","b","a"]);
});

test("public pages never expose drafts, unpriced active variants or other App/environment products", async t => {
  const f=fixture(t);
  f.add("manual");f.add("draft",{status:"draft"});f.add("unpriced",{price:null});
  f.add("part-priced");f.add("inactive");
  f.db.exec(`INSERT INTO store_product_variants(id,product_id,title,sku,price_cents,status) VALUES('null-active','part-priced','Null','NULL-ACTIVE',NULL,'active');
    UPDATE store_product_variants SET status='draft' WHERE product_id='inactive';`);
  f.add("easy",{kind:"design_product",mode:"easy_customize"});
  f.add("ready",{kind:"design_product",mode:"ready_to_buy"});
  f.add("model",{kind:"model",mode:"full_custom"});
  f.add("other-app",{kind:"model",mode:"full_custom",app:"other"});
  f.add("other-env",{kind:"model",mode:"full_custom",environment:"live"});
  const data=(await f.get()).data;
  assert.deepEqual(new Set(data.products.map(p=>p.id)),new Set(["manual","easy","ready","model"]));
  assert.equal(data.total,4);
  for(const p of data.products) {
    assert.deepEqual(Object.keys(p).sort(),["id","slug","title","imageUrl","sourceKind","customizationMode","priceCents","activeVariantCount","variants"].sort());
    assert.deepEqual(Object.keys(p.variants[0]).sort(),["id","title","priceCents"].sort());
  }
  f.state.connection={connected:false};
  assert.deepEqual((await f.get()).data.products.map(p=>p.id),["manual"]);
  assert.deepEqual(f.state.requests,[]);
});

test("search treats SQL wildcards and injected SQL literally", async t => {
  const f=fixture(t);f.add("special",{title:"A 50%_off mug"});f.add("normal",{title:"A normal mug"});
  assert.deepEqual((await f.get("q="+encodeURIComponent("%_"))).data.products.map(p=>p.id),["special"]);
  assert.equal((await f.get("q="+encodeURIComponent("' OR 1=1 --"))).data.total,0);
});

test("an empty catalog has zero total pages and no next page", async t => {
  const f=fixture(t);const {data}=await f.get();
  assert.deepEqual(data,{products:[],page:1,pageSize:24,total:0,totalPages:0,hasMore:false});
});

for(const query of ["page=0","page=-1","page=1.5","page=1e2","page=100001","page=","pageSize=0","pageSize=101","pageSize=NaN",
  "page=1&page=2","q=a&q=b","unknown=1","type=draft","sort=__proto__","sort=constructor","min=-1","min=bad","max=Infinity",
  "min=1.001","min=20&max=10","max=90071992547409.92","q="+"x".repeat(121),"q=%00"]) {
  test(`invalid product query returns 400: ${query.slice(0,70)}`,async t=>{
    const f=fixture(t);const {response,data}=await f.get(query);
    assert.equal(response.status,400);assert.equal(typeof data.error,"string");
  });
}

test("cart-products keeps its no-query legacy shape and enables the same filtered pagination explicitly", async t => {
  const f=fixture(t);
  for(let i=0;i<30;i++)f.add(`p${i}`);
  const legacy=(await f.get("",f.cart)).data;
  assert.equal(legacy.products.length,30);assert.deepEqual(Object.keys(legacy),["products"]);
  const {data}=await f.get("page=2&pageSize=10&type=standard",f.cart);
  assert.equal(data.products.length,10);assert.equal(data.page,2);assert.equal(data.total,30);assert.equal(data.hasMore,true);
  assert.equal((await f.get("pageSize=101",f.cart)).response.status,400);
});
