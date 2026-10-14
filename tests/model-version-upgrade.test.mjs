import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {NextRequest} from 'next/server.js';
import {createModelVersionFixture as fixture} from './helpers/model-version-fixture.mjs';


test('a newer publication does not hide old products or change their editor, metadata or frozen design',async t=>{
 const f=fixture(t),product=f.products.getProduct('product');
 assert.equal((await f.products.availablePublishedProducts())[0].sourceVersion,2);
 const selected=await f.context.customizationContext('product','variant',true);assert.equal(selected.manifest.version,2);
 const details=await f.load(resolve('lib/server/model-details.ts')).getModelDetails('product');assert.equal(details.publishedVersion,2);assert.equal(details.variants[0].salePrice,42);
 assert.equal((await f.products.saveProduct('product',{title:'Edited title'})).sourceVersion,2);
 const gallery=await f.media.productSourceMedia(product);assert.equal(gallery[0].version,3);assert.equal(gallery[0].id,'source:view:new');assert.match(gallery[0].url,/version=3/);
 assert.equal(f.products.getProduct('product').sourceVersion,2);
});

test('upgrading keeps every merchant value, variant identity, price and SKU, and never rewrites history',async t=>{
 const f=fixture(t),before=f.products.getProduct('product'),draft=f.db.prepare('SELECT * FROM customization_drafts').get(),order=f.db.prepare('SELECT * FROM demo_orders').get();
 const plan=await f.upgrade.inspectModelUpgrade('product');assert.equal(plan.currentVersion,2);assert.equal(plan.latestVersion,3);assert.deepEqual(plan.blockers,[]);
 const after=await f.upgrade.upgradeModelVersion('product',plan);
 assert.deepEqual({...after,sourceVersion:before.sourceVersion,updatedAt:before.updatedAt},before);
 assert.deepEqual(f.db.prepare('SELECT * FROM customization_drafts').get(),draft);assert.deepEqual(f.db.prepare('SELECT * FROM demo_orders').get(),order);
 const drafts=f.load(resolve('lib/server/customization-drafts.ts'));
 const old=await drafts.customizationContextForOwnedDraft([f.owner],'draft','product','variant');assert.equal(old.context.manifest.version,2);
 assert.equal((await f.context.customizationContext('product','variant',true)).manifest.version,3);
 const saved=await drafts.saveDraft(f.owner,'draft',3,'variant',{front:{objects:[{type:'text',text:'Still old geometry'}]}},undefined,undefined);
 assert.equal(saved.designReference.modelVersion,2);assert.equal(saved.designReference.print_areas[0].heightMm,50);
 assert.equal(await drafts.customizationContextForOwnedDraft([{kind:'guest',id:'other'}],'draft','product','variant'),null);
});

test('added specifications are unpriced drafts; removed or remapped specifications block upgrade without data loss',async t=>{
 const f=fixture(t);f.state.versions[3].variants.push({id:'large',name:'Large',optionValues:{Size:'Large'}});
 const plan=await f.upgrade.inspectModelUpgrade('product');assert.equal(plan.addedVariants.length,1);
 const after=await f.upgrade.upgradeModelVersion('product',plan);const old=after.variants.find(v=>v.id==='variant'),added=after.variants.find(v=>v.sourceVariantId==='large');
 assert.equal(old.sku,'MY-SKU');assert.equal(old.priceCents,1000);assert.equal(added.status,'draft');assert.equal(added.priceCents,null);assert.equal(after.status,'published');
 assert.equal(after.options[0].values[0].colorHex,'#AABBCC');assert.equal(after.options[0].values[1].value,'Large');
 f.state.latest=4;f.state.versions[4]={...structuredClone(f.state.versions[3]),version:4,variants:[]};
 const removed=await f.upgrade.inspectModelUpgrade('product');assert.equal(removed.blockers.length,2);await assert.rejects(f.upgrade.upgradeModelVersion('product',removed),/removes/);assert.equal(f.products.getProduct('product').sourceVersion,3);
 f.state.versions[4].variants=structuredClone(f.state.versions[3].variants);f.state.versions[4].variants[0].optionValues={Size:'Renamed'};
 const remapped=await f.upgrade.inspectModelUpgrade('product');await assert.rejects(f.upgrade.upgradeModelVersion('product',remapped),/mapping/);assert.equal(f.products.getProduct('product').variants[0].sku,'MY-SKU');
});

test('stale plans, changed connections and concurrent binding changes cannot upgrade or overwrite newer merchant edits',async t=>{
 const f=fixture(t),plan=await f.upgrade.inspectModelUpgrade('product');
 f.state.latest=4;f.state.versions[4]={...structuredClone(f.state.versions[3]),version:4};await assert.rejects(f.upgrade.upgradeModelVersion('product',plan),/changed/);
 f.state.latest=3;f.state.connection.environment='live';await assert.rejects(f.upgrade.upgradeModelVersion('product',plan),/App and environment/);f.state.connection.environment='development';
 f.state.afterRead=path=>{if(path.includes('/manifest?version=3'))f.db.exec("UPDATE store_products SET title='Concurrent merchant edit'; UPDATE store_product_variants SET price_cents=2400,sku='CHANGED-SKU'");};
 const result=await f.upgrade.upgradeModelVersion('product',plan);assert.equal(result.title,'Concurrent merchant edit');assert.equal(result.variants[0].priceCents,2400);assert.equal(result.variants[0].sku,'CHANGED-SKU');
});

test('withdrawal, missing snapshots and malformed identities fail closed; stamped old media stays readable after a newer publication',async t=>{
 const f=fixture(t);const response=await f.media.proxyProductMedia(new Request('https://shop.test/media?version=2'),f.products.getProduct('product'),'view:front');assert.equal(response.status,200);assert.ok(f.state.requests.includes('/v1/models/model/media/view%3Afront?version=2'));
 await assert.rejects(f.media.productSourceMedia(f.products.getProduct('product'),false,99),error=>error.status===404);
 f.state.available=false;assert.deepEqual(await f.products.availablePublishedProducts(),[]);assert.equal(await f.context.customizationContext('product','variant',true),null);
 f.state.available=true;delete f.state.versions[2];assert.deepEqual(await f.products.availablePublishedProducts(),[]);assert.equal(await f.context.customizationContext('product','variant',true),null);
});

test('upgrade endpoint checks admin session, role and CSRF before mutating the product',async t=>{
 const f=fixture(t),route=f.load(resolve('app/api/admin/products/[id]/model-version/route.ts'));
 for(const role of ['owner','staff']){
  f.db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(role,role,role+'@example.invalid','unused',role,'active',1,1);
  f.db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(createHash('sha256').update(role).digest('hex'),role,1,Math.floor(Date.now()/1000)+3600);
 }
 const params={params:Promise.resolve({id:'product'})},plan=await f.upgrade.inspectModelUpgrade('product');
 const request=(role,marker='1',origin='https://shop.test')=>new NextRequest('https://shop.test/api/admin/products/product/model-version',{method:'POST',headers:{cookie:'printine_admin_session='+role,'content-type':'application/json','x-printine-request':marker,origin},body:JSON.stringify(plan)});
 assert.equal((await route.GET(new NextRequest('https://shop.test/api/admin/products/product/model-version'),params)).status,401);
 assert.equal((await route.POST(request('staff'),params)).status,403);assert.equal((await route.POST(request('owner',''),params)).status,403);assert.equal((await route.POST(request('owner','1','https://evil.test'),params)).status,403);
 assert.equal((await route.POST(request('owner'),params)).status,200);assert.equal(f.products.getProduct('product').variants[0].sku,'MY-SKU');
});

test('old cart designs survive a template upgrade while future versions and changed owners are rejected',async t=>{
 const f=fixture(t);const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64');
 f.db.prepare(`INSERT INTO customization_previews(draft_id,revision,owner_kind,owner_id,product_id,variant_id,mime_type,bytes,created_at)
 VALUES('draft',3,'guest','buyer','product','variant','image/png',?,1)`).run(png);
 const cart=f.load(resolve('lib/server/cart-design-validation.ts')),line={productId:'product',variantId:'variant',personalizationMode:'full_custom',designSessionId:'draft',designReference:'3',quantity:1};
 await f.upgrade.upgradeModelVersion('product',await f.upgrade.inspectModelUpgrade('product'));
 assert.equal(cart.validCartDesigns([line],[f.owner]),true);
 assert.equal(cart.validCartDesigns([line],[{kind:'guest',id:'other'}]),false);
 f.db.exec('UPDATE customization_drafts SET model_version=4');assert.equal(cart.validCartDesigns([line],[f.owner]),false);
});

test('a failed variant insertion rolls back the entire upgrade; changed binding during network reads is detected',async t=>{
 const f=fixture(t);f.state.versions[3].variants.push({id:'large',name:'Large',optionValues:{Size:'Large'}});
 const plan=await f.upgrade.inspectModelUpgrade('product'),sku='POD-'+createHash('sha256').update(JSON.stringify(['product','model','large'])).digest('hex').slice(0,16).toUpperCase();
 f.db.exec("INSERT INTO store_products(id,source_kind,customization_mode,title,slug,created_at,updated_at) VALUES('other','manual','standard','Other','other',1,1)");
 f.db.prepare(`INSERT INTO store_product_variants(id,product_id,title,sku,status) VALUES('collision','other','Collision',?,'draft')`).run(sku);
 const before=f.products.getProduct('product');await assert.rejects(f.upgrade.upgradeModelVersion('product',await f.upgrade.inspectModelUpgrade('product')));assert.deepEqual(f.products.getProduct('product'),before);
 f.db.exec("DELETE FROM store_product_variants WHERE id='collision'");
 f.state.afterRead=path=>{if(path.includes('/manifest?version=3'))f.db.exec("UPDATE store_product_variants SET source_variant_id='changed'");};
 await assert.rejects(f.upgrade.upgradeModelVersion('product',plan),/changed while upgrading/);assert.equal(f.products.getProduct('product').sourceVersion,2);
});

test('original design asset URLs keep their model version after upgrade; future versions and unknown files cannot be requested',async t=>{
 const f=fixture(t);f.state.versions[2].assetFiles={mask:{fileName:'mask.png'}};
 await f.upgrade.upgradeModelVersion('product',await f.upgrade.inspectModelUpgrade('product'));
 const route=f.load(resolve('app/api/store/customization-model-assets/[productId]/[assetId]/[filename]/route.ts'));
 const params={params:Promise.resolve({productId:'product',assetId:'mask',filename:'mask.png'})};
 const response=await route.GET(new Request('https://shop.test/model-assets?variant=variant&version=2'),params);
 assert.equal(response.status,200);assert.ok(f.state.requests.includes('/v1/models/model/assets/mask/mask.png?version=2'));
 assert.equal((await route.GET(new Request('https://shop.test/model-assets?variant=variant&version=99'),params)).status,404);
 assert.equal((await route.GET(new Request('https://shop.test/model-assets?variant=variant&version=2'),{params:Promise.resolve({productId:'product',assetId:'mask',filename:'wrong.png'})})).status,404);
});

test('invalid target snapshots and printable geometry cannot overwrite the usable binding',async t=>{
 const f=fixture(t);const original=structuredClone(f.state.versions[3]);
 for(const change of [value=>{value.id='wrong';},value=>{value.version=4;},value=>{value.variants[0].id=null;},value=>{value.placements[0].widthMm=0;},value=>{value.variants[0].optionValues=['wrong'];}]){
  f.state.versions[3]=structuredClone(original);change(f.state.versions[3]);await assert.rejects(f.upgrade.inspectModelUpgrade('product'));assert.equal(f.products.getProduct('product').sourceVersion,2);
 }
});
