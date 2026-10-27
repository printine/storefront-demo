import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Module } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";

const file=resolve("lib/easy-order-preview.ts"),mod=new Module(file);
mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
const {easyOrderPreviewFromLoadedImage,easyOrderPreview}=mod.exports;

test("unchanged preview reuses only the matching loaded gallery image and fits the checkout image budget",async t=>{
  const old=globalThis.document;t.after(()=>{globalThis.document=old;});
  const draws=[],canvas={width:0,height:0,getContext:()=>({drawImage:image=>draws.push(image)}),toBlob:callback=>callback(new Blob(["webp"],{type:"image/webp"}))};
  const image={src:"https://shop.test/preview.png",complete:true,naturalWidth:4000,naturalHeight:2000};
  globalThis.document={baseURI:"https://shop.test/product",images:[{...image,src:"https://shop.test/other.png"},image],createElement:()=>canvas};
  const result=await easyOrderPreviewFromLoadedImage("/preview.png");
  assert.equal(result.type,"image/webp");assert.equal(draws[0],image);assert.equal(canvas.width,1200);assert.equal(canvas.height,600);
  image.complete=false;assert.equal(await easyOrderPreviewFromLoadedImage("/preview.png"),null);
  image.complete=true;canvas.toBlob=()=>{throw new Error("Tainted canvas");};
  assert.equal(await easyOrderPreviewFromLoadedImage("/preview.png"),null,"unsupported canvas allows the existing network fallback");
});

test("small composed previews preserve their pixels; large bitmap resources close even on encode failure",async t=>{
  const small=new Blob(["small"],{type:"image/png"});assert.equal(await easyOrderPreview(small),small);
  const oldDocument=globalThis.document,oldBitmap=globalThis.createImageBitmap;
  t.after(()=>{globalThis.document=oldDocument;globalThis.createImageBitmap=oldBitmap;});
  let closed=false;globalThis.createImageBitmap=async()=>({width:4000,height:4000,close:()=>{closed=true;}});
  globalThis.document={createElement:()=>({getContext:()=>null})};
  await assert.rejects(easyOrderPreview(new Blob(["jpeg"],{type:"image/jpeg"})),/prepare the order preview/);
  assert.equal(closed,true);
});


test("checkout's smaller byte target reduces dimensions and accepts PNG encoder fallback",async t=>{
 const previous=globalThis.document;t.after(()=>{globalThis.document=previous;});const sizes=[];
 const canvas={width:0,height:0,getContext:()=>({drawImage:()=>{}}),toBlob(callback){sizes.push(this.width);callback(new Blob([new Uint8Array(this.width>320?180001:179000)],{type:"image/png"}));}};
 globalThis.document={baseURI:"https://shop.test/",images:[{src:"https://shop.test/preview.png",complete:true,naturalWidth:4000,naturalHeight:2000}],createElement:()=>canvas};
 const preview=await easyOrderPreviewFromLoadedImage("/preview.png",180000);assert.equal(preview.type,"image/png");assert.ok(preview.size<=180000);assert.deepEqual(sizes,[1200,900,640,480,320]);
});
