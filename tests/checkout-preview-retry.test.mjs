import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire,Module} from "node:module";
import {resolve} from "node:path";
import * as React from "react";
import ts from "typescript";
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function find(node,predicate){if(!node||typeof node!=="object")return [];return [...(predicate(node)?[node]:[]),...React.Children.toArray(node.props?.children).flatMap(x=>find(x,predicate))];}
function fixture(t,{recover=true,accepted=false}={}){
 const cells=[],effects=[],requests=[],prepared=[],navigated=[];let cursor=0;
 const oldWindow=globalThis.window,oldFetch=globalThis.fetch;
 globalThis.window={location:{search:""},setTimeout:fn=>{setImmediate(fn);return 1;},clearTimeout:()=>{}};
 t.after(()=>{cells.forEach(x=>x?.cleanup?.());globalThis.window=oldWindow;globalThis.fetch=oldFetch;});
 const address={id:"addr",firstName:"Test",lastName:"Buyer",country:"US",address1:"1 Test St",city:"Test City",state:"NY",postal:"10001",phone:""};
 const auth={email:"test@example.invalid",firstName:"Test",lastName:"Buyer",phone:""},cart=[{id:"line",productId:"product",variantId:"variant",quantity:1,personalizationMode:"full_custom",designSessionId:"draft",designReference:"3",previewUrl:"/preview.png"}];
 const hooks={...React,useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;return[cells[i],value=>{cells[i]=typeof value==="function"?value(cells[i]):value;}];},useRef(initial){const i=cursor++;return cells[i]??={current:initial};},useEffect(fn,deps){const i=cursor++,previous=cells[i];if(!previous||deps.some((v,j)=>v!==previous.deps[j]))effects.push(()=>{previous?.cleanup?.();cells[i]={deps,cleanup:fn()};});}};
 const file=resolve("app/(store)/checkout/page.tsx"),mod=new Module(file),require=createRequire(file);
 mod.require=id=>{
  if(id==="react")return hooks;if(id==="next/link")return {__esModule:true,default:"a"};if(id==="next/navigation")return {useRouter:()=>({push:path=>navigated.push(path)})};
  if(id==="@/lib/store")return {useStore:()=>({cart,auth,authReady:true,cartSyncError:null}),clearCart:async()=>{},refreshAccountCart:async()=>{}};
  if(id==="@/lib/cart-catalog")return {cartLines:()=>[{item:cart[0],product:{id:"product",title:"Test product",sourceKind:"model"},variant:{title:"ONE",priceCents:1000}}],cartSubtotalCents:()=>1000};
  if(id==="@/lib/catalog")return {money:n=>`$${n}`};if(id==="@/lib/use-purchasable-products")return {usePurchasableProducts:()=>({products:[],loading:false,error:null})};
  if(id==="@/lib/customer-addresses")return {listAddresses:async()=>[address]};if(id==="@/lib/countries")return {normalizeCountryCode:x=>x};
  if(id==="@/lib/shipping-client")return {listShippingDestinations:async()=>({countries:[{code:"US",name:"United States"}]}),getShippingQuotes:async()=>({subtotalCents:1000,options:[{quoteId:"quote",name:"Standard",priceCents:500,minDays:3,maxDays:7}]})};
  if(id==="@/lib/prepare-order-previews")return {prepareCartOrderPreviews:async lines=>{prepared.push(lines);if(!recover)throw new Error("Preview unavailable");}};
  if(id==="@/components/ProductArtwork")return {ProductPlaceholder:"Placeholder"};if(id==="@/lib/checkout-payment")return {STRIPE_PENDING_KEY:"test"};
  return require(id);
 };
 globalThis.fetch=async(path,init)=>{if(path==="/api/store/checkout/config")return Response.json({stripe:false});requests.push(JSON.parse(init.body));return requests.length===1&&!accepted?Response.json({error:"Needs thumbnail",code:"CHECKOUT_PREVIEW_REQUIRED"},{status:409}):Response.json({order:{orderNo:"TESTORDER"},accessToken:"TESTACCESS"});};
 mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
 return {requests,prepared,navigated,render:()=>{cursor=0;const tree=mod.exports.default();effects.splice(0).forEach(fn=>fn());return tree;}};
}
async function ready(f){let tree;for(let i=0;i<5;i++){tree=f.render();await flush();}tree=f.render();const radio=find(tree,n=>n.type==="input"&&n.props.type==="radio")[0];assert.ok(radio);radio.props.onChange();tree=f.render();f.prepared.length=0;const button=find(tree,n=>n.type==="button"&&n.props["aria-busy"]===false)[0];assert.equal(button.props.disabled,false);return button;}
test("checkout repairs a legacy preview and retries the exact same order request once",async t=>{
 const f=fixture(t),button=await ready(f);await button.props.onClick();assert.equal(f.requests.length,2);assert.deepEqual(f.requests[1],f.requests[0]);assert.equal(f.prepared.length,1);assert.match(f.requests[0].idempotencyKey,/^idem_/);assert.equal(f.navigated.length,1);
});
test("thumbnail failure keeps checkout retryable and never sends another order",async t=>{
 const f=fixture(t,{recover:false}),button=await ready(f);await button.props.onClick();assert.equal(f.requests.length,1);assert.equal(f.navigated.length,0);const tree=f.render();assert.equal(find(tree,n=>n.props.role==="alert")[0].props.children,"Preview unavailable");
});
test("an already accepted replay does not depend on thumbnail preparation",async t=>{
 const f=fixture(t,{accepted:true,recover:false}),button=await ready(f);await button.props.onClick();assert.equal(f.requests.length,1);assert.equal(f.prepared.length,0);assert.equal(f.navigated.length,1);
});
