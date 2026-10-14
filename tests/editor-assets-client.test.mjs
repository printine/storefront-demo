import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Module} from 'node:module';
import {resolve} from 'node:path';
import ts from 'typescript';
const file=resolve('lib/editor-assets-client.ts'),mod=new Module(file);
mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {editorLibraryAdapters}=mod.exports;

test('native SDK adapters call only canonical directories and normalize fonts, shapes and nested cliparts',async t=>{
 const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});const calls=[];
 globalThis.fetch=async(path,init)=>{
  calls.push({path,init});
  const data=path.endsWith('/fonts')?[{name:'Font',variants:[{weight:400,style:'normal',url:'https://shop.test/api/v1/editor/fonts/f/variants/v/file/font.ttc?v='+('a'.repeat(64))}]}]:path.includes('/shapes')?[{id:'shape',name:'Star',asset_url:'https://shop.test/api/v1/editor/shapes/s/file/asset.svg',thumbnail_url:null}]:[{id:'category',name:'Art',cliparts:[{id:'clip',name:'Cat',asset_url:'https://shop.test/api/v1/editor/cliparts/c/file/asset.png'}]}];
  return Response.json({success:true,data,...(path.includes('/shapes')?{pagination:{page:2,limit:30,total:45,total_pages:2}}:{})});
 };
 const errors=[],adapters=editorLibraryAdapters(message=>errors.push(message));
 const fonts=await adapters.fonts.list();assert.equal(fonts[0].family,'Font');assert.ok(fonts[0].files[0].url.includes('/font.ttc?v='));
 assert.deepEqual(fonts[0].variants,['400']);
 const shapes=await adapters.shapes.list({page:2,pageSize:30});assert.equal(shapes.page,2);assert.equal(shapes.total,45);assert.equal(shapes.items[0].name,'Star');
 const cats=await adapters.clipart.listCategories();assert.equal(cats[0].cliparts[0].url,'https://shop.test/api/v1/editor/cliparts/c/file/asset.png');
 assert.deepEqual(calls.map(call=>call.path),['/api/v1/editor/fonts','/api/v1/editor/shapes?page=2&limit=30','/api/v1/editor/clipart-categories']);
 assert.ok(calls.every(call=>call.init.credentials==='same-origin'&&call.init.cache==='no-store'&&call.init.headers===undefined));assert.equal(errors.length,0);
});

test('font failures reach the host alert even when the SDK catches the rejected promise',async t=>{
 const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});const errors=[];
 globalThis.fetch=async()=>Response.json({data:null,error:{code:'ASSETS_SCOPE_REQUIRED',message:'Enable assets:read in Developer Center.'},request_id:'req_'+'b'.repeat(32)},{status:403});
 const adapters=editorLibraryAdapters(message=>errors.push(message));
 await assert.rejects(adapters.fonts.list(),/assets:read.*Request ID/);assert.equal(errors.length,1);assert.match(errors[0],/Enable assets:read/);
});

test('colors adapter loads ordered store presets, supports empty palettes and reports failures',async t=>{
 const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});const errors=[];
 const adapter=editorLibraryAdapters(message=>errors.push(message));
 globalThis.fetch=async(path,init)=>{assert.equal(path,'/api/v1/editor/colors');assert.equal(init.credentials,'same-origin');return Response.json({success:true,data:['#AABBCC','#FFFFFF']});};
 assert.deepEqual(await adapter.colors.list(),['#AABBCC','#FFFFFF']);
 globalThis.fetch=async()=>Response.json({success:true,data:[]});assert.deepEqual(await adapter.colors.list(),[]);
 globalThis.fetch=async()=>Response.json({success:true,data:['red']});await assert.rejects(adapter.colors.list(),/invalid color palette/);
 globalThis.fetch=async()=>Response.json({data:null,error:{message:'Palette unavailable'}},{status:503});await assert.rejects(adapter.colors.list(),/Palette unavailable/);
 assert.equal(errors.length,2);
});
