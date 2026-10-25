import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire,Module} from "node:module";
import {resolve} from "node:path";
import * as React from "react";
import ts from "typescript";
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function text(node){if(node==null||typeof node==="boolean")return "";if(typeof node!=="object")return String(node);return React.Children.toArray(node.props?.children).map(text).join("");}
function find(node,predicate){if(!node||typeof node!=="object")return [];return [...(predicate(node)?[node]:[]),...React.Children.toArray(node.props?.children).flatMap(x=>find(x,predicate))];}
function fixture(t,{fail=false}={}){
 const cells=[],effects=[],removed=[];let cursor=0,finish;
 const state={fail,cart:[{id:"line",productId:"product",variantId:"variant",quantity:1}]};
 const hooks={...React,useState(initial){const i=cursor++;if(!(i in cells))cells[i]=initial;return[cells[i],value=>{cells[i]=typeof value==="function"?value(cells[i]):value;}];},useRef(initial){const i=cursor++;return cells[i]??={current:initial};},useEffect(){cursor++;}};
 const file=resolve("app/(store)/cart/page.tsx"),mod=new Module(file),require=createRequire(file);
 mod.require=id=>{
  if(id==="react")return hooks;if(id==="next/link")return {__esModule:true,default:"a"};
  if(id==="@/lib/store")return {useStore:()=>({cart:state.cart,authReady:true,cartSyncError:null}),removeItem:async id=>{removed.push(id);await new Promise(resolve=>{finish=resolve;});if(state.fail)throw new Error("Try again");state.cart=[];},retryCartSync:async()=>{},updateQty:async()=>{}};
  if(id==="@/lib/cart-catalog")return {cartLines:cart=>cart.map(item=>({item,product:{title:"Custom shoes"},variant:{priceCents:1500},imageUrl:"/preview.png"})),cartSubtotalCents:()=>1500};
  if(id==="@/lib/catalog")return {money:n=>`$${n}`};if(id==="@/lib/use-purchasable-products")return {usePurchasableProducts:()=>({products:[],loading:false,error:null})};
  if(id==="@/components/RemoveCartItemDialog")return {RemoveCartItemDialog:"RemoveCartItemDialog"};
  if(id==="@/components/ProductArtwork")return {ProductPlaceholder:"Placeholder"};if(id==="@/lib/prepare-order-previews")return {prepareCartOrderPreviews:async()=>{}};
  return require(id);
 };
 mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
 return {state,removed,finish:()=>finish(),render:()=>{cursor=0;const tree=mod.exports.default();effects.splice(0).forEach(fn=>fn());return tree;}};
}
const remove=tree=>find(tree,n=>n.type==="button"&&text(n).trim()==="Remove")[0];
const modal=tree=>find(tree,n=>n.type==="RemoveCartItemDialog")[0];
test("first click and Keep item never mutate the bag; confirming twice sends one removal",async t=>{
 const f=fixture(t);remove(f.render()).props.onClick();let tree=f.render();assert.deepEqual(f.removed,[]);assert.equal(modal(tree).props.title,"Custom shoes");
 modal(tree).props.onCancel();tree=f.render();assert.equal(modal(tree),undefined);assert.equal(f.state.cart.length,1);
 remove(tree).props.onClick();tree=f.render();modal(tree).props.onConfirm();modal(tree).props.onConfirm();assert.deepEqual(f.removed,["line"]);
 assert.equal(modal(f.render()).props.busy,true);f.finish();await flush();assert.equal(modal(f.render()),undefined);assert.equal(f.state.cart.length,0);
});
test("failed removal keeps the item and confirmation open with an actionable retry",async t=>{
 const f=fixture(t,{fail:true});remove(f.render()).props.onClick();modal(f.render()).props.onConfirm();f.finish();await flush();let tree=f.render();
 assert.equal(f.state.cart.length,1);assert.equal(modal(tree).props.error,"Try again");assert.equal(modal(tree).props.busy,false);
 f.state.fail=false;modal(tree).props.onConfirm();f.finish();await flush();assert.equal(f.removed.length,2);assert.equal(f.state.cart.length,0);
});
