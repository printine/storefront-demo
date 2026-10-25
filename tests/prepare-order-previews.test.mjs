import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire,Module} from "node:module";
import {resolve} from "node:path";
import ts from "typescript";
function fixture(t,{ready=false,fail=false}={}){
 const requests=[],encodes=[],state={ready,fail},file=resolve("lib/prepare-order-previews.ts"),mod=new Module(file),require=createRequire(file);
 mod.require=id=>id==="./order-preview-limits"?{ORDER_PREVIEW_TARGET_BYTES:180000}:id==="./easy-order-preview"?{
  easyOrderPreviewFromLoadedImage:async(url,limit)=>{encodes.push({url,limit});return new Blob(["small"],{type:"image/webp"});},easyOrderPreview:()=>{throw new Error("loaded image should be reused");}
 }:require(id);
 mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
 const previous=globalThis.fetch;t.after(()=>{globalThis.fetch=previous;});
 globalThis.fetch=async(url,init={})=>{requests.push({url,...init});await new Promise(resolve=>setImmediate(resolve));if(state.fail)return Response.json({error:"Temporary failure"},{status:503});return Response.json(init.method==="POST"?{ready:true}:{ready:state.ready,sourceSha256:"a".repeat(64)});};
 return {...mod.exports,requests,encodes,state};
}
const full={personalizationMode:"full_custom",designSessionId:"draft",designReference:"3",previewUrl:"https://untrusted.invalid/art.png"};
test("preparation deduplicates concurrent Full and Easy lines, uses canonical preview URLs and uploads only bounded display images",async t=>{
 const f=fixture(t),lines=[full,full,{personalizationMode:"easy_customize",designSessionId:"easy",designReference:"1"},{personalizationMode:"standard"}];
 await Promise.all([f.prepareCartOrderPreviews(lines),f.prepareCartOrderPreviews(lines)]);
 assert.equal(f.requests.length,4);assert.equal(f.encodes.length,2);assert.ok(f.encodes.every(x=>x.limit===180000));
 assert.deepEqual(f.encodes.map(x=>x.url).sort(),["/api/store/customizations/draft/preview?revision=3","/api/store/easy-customizations/easy/preview"]);
 for(const request of f.requests.filter(x=>x.method==="POST")){assert.equal(request.body.type,"image/webp");assert.ok(request.body.size<=180000);assert.equal(request.headers["x-printine-request"],"1");assert.equal(request.headers["x-printine-preview-source"],"a".repeat(64));}
 assert.ok(f.requests.every(x=>x.url.startsWith("/api/store/checkout/previews/")&&x.credentials==="same-origin"));
});
test("ready thumbnails skip decoding and uploads; failed preparation can retry without a poisoned promise",async t=>{
 const f=fixture(t,{ready:true});await f.prepareCartOrderPreviews([full]);assert.equal(f.encodes.length,0);assert.equal(f.requests.length,1);
 f.state.fail=true;await assert.rejects(f.prepareCartOrderPreviews([full]),/Temporary failure/);
 f.state.fail=false;f.state.ready=false;await f.prepareCartOrderPreviews([full]);assert.equal(f.encodes.length,1);assert.equal(f.requests.at(-1).method,"POST");
});
