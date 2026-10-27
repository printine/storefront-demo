import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {createModelVersionFixture as fixture} from './helpers/model-version-fixture.mjs';
const rules={markupPercent:50,minimumMarkupCny:10,exchangeRateCnyPerUsd:7,rounding:'up_cent'};
const source={id:'new-model',name:'Importable shirt',publishedVersion:3,variants:[
 {id:'small',name:'Small',optionValues:{Size:'S'},salePrice:42,saleCurrency:'CNY',costPrice:1},
 {id:'large',name:'Large',optionValues:{Size:'L'},salePrice:56,saleCurrency:'CNY',costPrice:999},
 {id:'missing',name:'Missing',optionValues:{Size:'XL'},salePrice:null,saleCurrency:'CNY'},
 {id:'usd',name:'Other currency',optionValues:{Size:'2XL'},salePrice:5,saleCurrency:'USD'},
]};
function setup(t,configured=true) {
 const f=fixture(t),pricing=f.load(resolve('lib/server/pricing.ts'));
 if(configured)pricing.savePricingSettings({rules,version:0});
 f.state.response=path=>{
  if(path==='/v1/models/new-model')return Response.json(source);
  if(path==='/v1/design-products/work')return Response.json({id:'work',title:'Approved work',modelId:'new-model',revision:2,mode:'ready_to_buy',variants:source.variants});
  throw new Error('Unexpected request '+path);
 };
 return {...f,pricing};
}

test('new imports calculate each Model SKU independently, preserve bindings, and always stay in draft',async t=>{
 const f=setup(t),product=await f.products.createProduct({sourceKind:'model',sourceId:'new-model'});
 assert.equal(product.status,'draft');assert.equal(product.currency,'USD');
 assert.deepEqual(product.variants.map(v=>[v.sourceVariantId,v.optionValues.Size,v.priceCents]),[['small','S',900],['large','L',1200],['missing','XL',null],['usd','2XL',null]]);
 assert.deepEqual(product.options,[{name:'Size',values:[{value:'S'},{value:'L'},{value:'XL'},{value:'2XL'}]}]);
 await assert.rejects(f.products.saveProduct(product.id,{status:'published'}),/Set a price for every active SKU/);
 const overrides=product.variants.map((v,index)=>({...v,priceCents:2000+index}));
 const saved=await f.products.saveProduct(product.id,{variants:overrides});
 assert.deepEqual(saved.variants.map(v=>v.priceCents),[2000,2001,2002,2003]);assert.equal(saved.status,'draft');
 f.pricing.savePricingSettings({rules:{...rules,markupPercent:999},version:1});
 const duplicate=await f.products.createProduct({sourceKind:'model',sourceId:'new-model'});
 assert.equal(duplicate.id,product.id);assert.deepEqual(duplicate.variants.map(v=>v.priceCents),[2000,2001,2002,2003]);
 assert.equal(f.db.prepare('SELECT subtotal_cents FROM demo_orders WHERE id=?').get('order').subtotal_cents,1000);
});

test('unconfigured rules and manual products never receive automatic prices',async t=>{
 const f=setup(t,false),product=await f.products.createProduct({sourceKind:'model',sourceId:'new-model'});
 assert.ok(product.variants.every(v=>v.priceCents===null));
 f.pricing.savePricingSettings({rules,version:0});
 const unchanged=await f.products.createProduct({sourceKind:'model',sourceId:'new-model'});assert.ok(unchanged.variants.every(v=>v.priceCents===null));
 const manual=await f.products.createProduct({sourceKind:'manual',title:'Handmade',sku:'MANUAL-1'});
 assert.equal(manual.status,'draft');assert.equal(manual.variants[0].priceCents,null);
 const saved=await f.products.saveProduct(manual.id,{variants:[{...manual.variants[0],priceCents:1399}]});assert.equal(saved.variants[0].priceCents,1399);
});

test('Design Work imports leave missing published API prices unset without inventing SKU bindings',async t=>{
 const f=setup(t),product=await f.products.createProduct({sourceKind:'design_product',sourceId:'work'});
 assert.equal(product.status,'draft');assert.equal(product.sourceVersion,2);assert.equal(product.variants.length,1);
 assert.equal(product.variants[0].sourceVariantId,null);assert.equal(product.variants[0].priceCents,null);assert.equal(product.variants[0].title,'Default');
 assert.deepEqual(f.state.requests,['/v1/design-products/work']); // No associated Model pricing fallback.
 const saved=await f.products.saveProduct(product.id,{variants:[{...product.variants[0],priceCents:2400}]});assert.equal(saved.variants[0].priceCents,2400);
 const editor=readFileSync('components/admin/StoreProductEditor.tsx','utf8');assert.match(editor,/If Printine has not published a CNY SKU price/);assert.match(editor,/enter a confirmed USD selling price manually/i);
});

test('saved pricing rules never reprice existing merchant SKUs or newly added template upgrade SKUs',async t=>{
 const f=fixture(t),pricing=f.load(resolve('lib/server/pricing.ts'));pricing.savePricingSettings({rules,version:0});
 const orderBefore=f.db.prepare('SELECT * FROM demo_orders WHERE id=?').get('order');
 f.state.versions[3].variants.push({id:'new',name:'New',optionValues:{Size:'New'},salePrice:70,saleCurrency:'CNY'});
 const updated=await f.upgrade.upgradeModelVersion('product',await f.upgrade.inspectModelUpgrade('product'));
 assert.equal(updated.variants.find(v=>v.id==='variant').priceCents,1000);assert.equal(updated.variants.find(v=>v.sourceVariantId==='new').priceCents,null);
 assert.equal(updated.variants.find(v=>v.sourceVariantId==='new').status,'draft');assert.deepEqual(f.db.prepare('SELECT * FROM demo_orders WHERE id=?').get('order'),orderBefore);
});

test('a directly published designer-product price populates its supported SKU without using Model prices',async t=>{
 const f=setup(t);
 f.state.response=path=>{assert.equal(path,'/v1/design-products/priced-work');return Response.json({id:'priced-work',title:'Priced work',modelId:'new-model',revision:2,mode:'ready_to_buy',salePrice:70,saleCurrency:'CNY'});};
 const product=await f.products.createProduct({sourceKind:'design_product',sourceId:'priced-work'});
 assert.equal(product.status,'draft');assert.equal(product.variants.length,1);assert.equal(product.variants[0].sourceVariantId,null);assert.equal(product.variants[0].priceCents,1500);
 const override={...product.variants[0],priceCents:1999};await f.products.saveProduct(product.id,{variants:[override]});
 assert.equal((await f.products.createProduct({sourceKind:'design_product',sourceId:'priced-work'})).variants[0].priceCents,1999);
});
