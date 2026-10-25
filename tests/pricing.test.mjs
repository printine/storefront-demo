import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire, Module} from 'node:module';
import {resolve} from 'node:path';
import ts from 'typescript';
const path=resolve('lib/pricing.ts'),mod=new Module(path);mod.require=createRequire(path);
mod._compile(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path);
const {parsePricingRules,parsePricingUpdate,calculateDefaultPrice,defaultImportPrice}=mod.exports;
const rules={markupPercent:25,minimumProfitCny:20,exchangeRateCnyPerUsd:7.2,domesticShippingReserveCny:2,warehouseHandlingReserveCny:1,afterSalesReserveCny:3,rounding:'up_cent'};

test('pricing uses estimated per-SKU cost plus the larger of markup and absolute minimum profit',()=>{
 const result=calculateDefaultPrice(42,rules);
 assert.deepEqual(result,{ok:true,priceCents:945,skuCostCny:42,reservesCny:6,estimatedCostCny:48,profitCny:20,sellingPriceCny:68,unroundedUsd:68/7.2});
 const markup=calculateDefaultPrice(42,{...rules,minimumProfitCny:5});
 assert.equal(markup.estimatedCostCny,48);assert.equal(markup.profitCny,12);assert.equal(markup.sellingPriceCny,60);assert.equal(markup.priceCents,834);
 assert.deepEqual(rules,{markupPercent:25,minimumProfitCny:20,exchangeRateCnyPerUsd:7.2,domesticShippingReserveCny:2,warehouseHandlingReserveCny:1,afterSalesReserveCny:3,rounding:'up_cent'});
});

test('exact decimal conversion avoids spurious upward cents, and every rounding rule rounds upward',()=>{
 const base={...rules,markupPercent:0,minimumProfitCny:0,exchangeRateCnyPerUsd:1,domesticShippingReserveCny:0,warehouseHandlingReserveCny:0,afterSalesReserveCny:0};
 assert.equal(calculateDefaultPrice(.29,base).priceCents,29);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_cent'}).priceCents,1001);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_0_50'}).priceCents,1050);
 assert.equal(calculateDefaultPrice(10.50,{...base,rounding:'up_0_50'}).priceCents,1050);
 assert.equal(calculateDefaultPrice(10.01,{...base,rounding:'up_dollar'}).priceCents,1100);
 assert.equal(calculateDefaultPrice(10.99,{...base,rounding:'up_99'}).priceCents,1099);
 assert.equal(calculateDefaultPrice(11,{...base,rounding:'up_99'}).priceCents,1199);
 assert.equal(calculateDefaultPrice(10.01,{...base,markupPercent:12.34,exchangeRateCnyPerUsd:7.123456}).priceCents,158);
 // Less than a CNY cent of percentage profit must still be retained through USD conversion.
 assert.equal(calculateDefaultPrice(.01,{...base,markupPercent:.01}).priceCents,2);
 assert.equal(calculateDefaultPrice(0,base).ok,false);
 assert.equal(calculateDefaultPrice(1,{...base,exchangeRateCnyPerUsd:.000001}).priceCents,100000000);
 assert.equal(calculateDefaultPrice(1.01,{...base,exchangeRateCnyPerUsd:.000001}).ok,false);
});

test('invalid, negative, excessive, imprecise and missing numeric values fail validation',()=>{
 for(const key of ['markupPercent','minimumProfitCny','exchangeRateCnyPerUsd','domesticShippingReserveCny','warehouseHandlingReserveCny','afterSalesReserveCny']) {
  for(const value of [null,undefined,'2',NaN,Infinity,-1,1000001]) assert.equal(parsePricingRules({...rules,[key]:value}),null,`${key}: ${value}`);
 }
 for(const patch of [{markupPercent:10000.01},{markupPercent:1.001},{minimumProfitCny:1.001},{exchangeRateCnyPerUsd:0},{exchangeRateCnyPerUsd:.0000001},{rounding:'nearest_cent'}]) assert.equal(parsePricingRules({...rules,...patch}),null);
 for(const cost of [undefined,null,'42',-1,NaN,Infinity,1000001,1.001]) assert.equal(calculateDefaultPrice(cost,rules).ok,false);
 for(const version of [-1,.1,NaN,Number.MAX_SAFE_INTEGER]) assert.equal(parsePricingUpdate({version,rules}),null);
 assert.deepEqual(parsePricingUpdate({version:0,rules}),{version:0,rules});
});

test('new Model defaults use only public CNY catalog costs; incomplete Design Work designer costs stay unset',()=>{
 assert.deepEqual(defaultImportPrice('model',{salePrice:42,saleCurrency:'CNY',costPrice:999},rules),{status:'priced',priceCents:945});
 for(const source of [{salePrice:null,saleCurrency:'CNY'},{salePrice:42,saleCurrency:'USD'},{salePrice:42},{salePrice:-4,saleCurrency:'CNY'},null]) assert.equal(defaultImportPrice('model',source,rules).status,'unavailable');
 const design=defaultImportPrice('design_product',{salePrice:42,saleCurrency:'CNY',costPrice:1},rules);
 assert.equal(design.priceCents,null);assert.equal(design.status,'unavailable');assert.match(design.reason,/designer-inclusive SKU cost/);assert.match(design.reason,/manually/);
 assert.equal(defaultImportPrice('model',{salePrice:42,saleCurrency:'CNY'},null).status,'unconfigured');
});
