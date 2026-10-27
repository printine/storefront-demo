import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {resolve} from 'node:path';
import ts from 'typescript';
const path=resolve('lib/pricing.ts'),mod=new Module(path);mod.require=createRequire(path);
mod._compile(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path);
const {parsePricingRules,parsePricingUpdate,calculateDefaultPrice,defaultImportPrice}=mod.exports;
const rules={markupPercent:25,minimumMarkupCny:20,exchangeRateCnyPerUsd:7.2,rounding:'up_cent'};

test('each SKU uses the API price plus the larger of percentage markup and minimum markup',()=>{
 const result=calculateDefaultPrice(42,rules);
 assert.deepEqual(result,{ok:true,priceCents:862,skuPriceCny:42,markupCny:20,sellingPriceCny:62,unroundedUsd:62/7.2});
 const percentage=calculateDefaultPrice(42,{...rules,minimumMarkupCny:5});
 assert.equal(percentage.skuPriceCny,42);assert.equal(percentage.markupCny,10.5);assert.equal(percentage.sellingPriceCny,52.5);assert.equal(percentage.priceCents,730);
 assert.equal(calculateDefaultPrice(56,rules).priceCents,1056);
 assert.deepEqual(rules,{markupPercent:25,minimumMarkupCny:20,exchangeRateCnyPerUsd:7.2,rounding:'up_cent'});
});

test('exact decimal conversion and every rounding policy preserve fractional markup',()=>{
 const base={...rules,markupPercent:0,minimumMarkupCny:0,exchangeRateCnyPerUsd:1};
 assert.equal(calculateDefaultPrice(.29,base).priceCents,29);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_cent'}).priceCents,1001);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_0_50'}).priceCents,1050);
 assert.equal(calculateDefaultPrice(10.50,{...base,rounding:'up_0_50'}).priceCents,1050);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_dollar'}).priceCents,1100);
 assert.equal(calculateDefaultPrice(10.99,{...base,rounding:'up_99'}).priceCents,1099);
 assert.equal(calculateDefaultPrice(11,{...base,rounding:'up_99'}).priceCents,1199);
 assert.equal(calculateDefaultPrice(10.01,{...base,markupPercent:12.34,exchangeRateCnyPerUsd:7.123456}).priceCents,158);
 assert.equal(calculateDefaultPrice(.01,{...base,markupPercent:.01}).priceCents,2);
 assert.equal(calculateDefaultPrice(0,base).ok,false);
 assert.equal(calculateDefaultPrice(1,{...base,exchangeRateCnyPerUsd:.000001}).priceCents,100000000);
 assert.equal(calculateDefaultPrice(1.01,{...base,exchangeRateCnyPerUsd:.000001}).ok,false);
});

test('invalid numeric inputs, missing API prices and unsupported rounding fail closed',()=>{
 for(const key of ['markupPercent','minimumMarkupCny','exchangeRateCnyPerUsd'])for(const value of [null,undefined,'2',NaN,Infinity,-1,1000001])assert.equal(parsePricingRules({...rules,[key]:value}),null,`${key}: ${value}`);
 for(const patch of [{markupPercent:10000.01},{markupPercent:1.001},{minimumMarkupCny:1.001},{exchangeRateCnyPerUsd:0},{exchangeRateCnyPerUsd:.0000001},{rounding:'nearest_cent'}])assert.equal(parsePricingRules({...rules,...patch}),null);
 for(const price of [undefined,null,'42',-1,NaN,Infinity,1000001,1.001])assert.equal(calculateDefaultPrice(price,rules).ok,false);
 for(const version of [-1,.1,NaN,Number.MAX_SAFE_INTEGER])assert.equal(parsePricingUpdate({version,rules}),null);
 assert.deepEqual(parsePricingUpdate({version:0,rules}),{version:0,rules});
});

test('obsolete saved fields never affect the formula and the old minimum field remains readable',()=>{
 const legacy={markupPercent:25,minimumProfitCny:20,exchangeRateCnyPerUsd:7.2,rounding:'up_cent',domesticShippingReserveCny:1000,warehouseHandlingReserveCny:2000,afterSalesReserveCny:3000};
 assert.deepEqual(parsePricingRules(legacy),rules);assert.deepEqual(calculateDefaultPrice(42,legacy),calculateDefaultPrice(42,rules));
 assert.deepEqual(Object.keys(parsePricingRules(legacy)).sort(),['exchangeRateCnyPerUsd','markupPercent','minimumMarkupCny','rounding']);
});

test('Models and designer products share the same published-price formula; private costs are ignored',()=>{
 for(const kind of ['model','design_product']){
  assert.deepEqual(defaultImportPrice(kind,{salePrice:42,saleCurrency:'CNY',costPrice:999},rules),{status:'priced',priceCents:862});
  for(const source of [{salePrice:null,saleCurrency:'CNY'},{salePrice:42,saleCurrency:'USD'},{salePrice:42},{salePrice:-4,saleCurrency:'CNY'},null])assert.equal(defaultImportPrice(kind,source,rules).status,'unavailable');
 }
 assert.equal(defaultImportPrice('model',{salePrice:42,saleCurrency:'CNY'},null).status,'unconfigured');
});
