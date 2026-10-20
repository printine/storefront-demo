// Local-only browser QA with in-memory synthetic shop/Gateway data. No orders or production credentials.
import assert from 'node:assert/strict';
import {createRequire,Module} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync,realpathSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';
const require=createRequire(import.meta.url),wranglerRequire=createRequire(require.resolve('wrangler/package.json'));
const {build}=wranglerRequire('esbuild'),sdkRequire=createRequire(realpathSync('node_modules/@printine/pod-editor/package.json'));
const temp=mkdtempSync(join(tmpdir(),'printine-editor-browser-'));
const key='synthetic_editor_assets_key_not_live',token='synthetic_editor_guest_'+'x'.repeat(32),version='a'.repeat(64);
const fontPath=process.env.EDITOR_QA_FONT_PATH || '/System/Library/Fonts/Supplemental/Arial.ttf';
const font=readFileSync(fontPath),collectionPath=process.env.EDITOR_QA_TTC_PATH || '/System/Library/Fonts/Helvetica.ttc';
const collection=readFileSync(collectionPath);
const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="14" fill="#c54a35"/><path d="M16 42L32 58L64 24" stroke="white" stroke-width="8" fill="none"/></svg>');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64');
const requests=[],upstreamRequests=[],assetResponses=[];
let gatewayOrigin,shopOrigin,results;
const file=(path)=>gatewayOrigin+'/api/v1/editor/'+path+'?v='+version;
const gateway=createServer(async(request,response)=>{
 assert.equal(request.headers.authorization,'Bearer '+key);
 assert.equal(request.headers.cookie,undefined);assert.equal(request.headers['x-printine-app-id'],undefined);
 const url=new URL(request.url,gatewayOrigin);upstreamRequests.push(url.pathname);
 response.setHeader('cache-control','private, no-store');response.setHeader('x-content-type-options','nosniff');
 if(url.searchParams.has('v')&&url.searchParams.get('v')!==version){response.writeHead(404,{'content-type':'application/json'});response.end(JSON.stringify({data:null,error:{code:'NOT_FOUND',message:'Stale fixture'},request_id:'req_'+'b'.repeat(32)}));return;}
 const base=url.pathname.slice('/api/v1/editor/'.length);
 let data;
 if(base==='fonts')data={success:true,data:[{id:'font',name:'Fixture Sans',slug:'fixture',preview_text:'Printine',variants:[{id:'regular',name:'Regular.ttf',weight:400,style:'normal',format:'ttf',url:file('fonts/font/variants/regular/file/font.ttf')}]},{id:'collection',name:'Fixture Collection',variants:[{id:'ttc',name:'Collection',weight:400,style:'normal',format:'ttf',url:file('fonts/collection/variants/ttc/file/font.ttc')}]}]};
 if(base==='shapes')data={success:true,data:[{id:'shape',name:'Check',tags:[{id:'tag',name:'Geometry',slug:'geometry'}],asset_url:file('shapes/shape/file/asset.svg'),thumbnail_url:file('shapes/shape/thumbnail/thumbnail.svg')}],pagination:{page:1,limit:30,total:1,total_pages:1}};
 if(base==='clipart-categories')data={success:true,data:[{id:'category',name:'Fixture art',slug:'fixture',thumbnail_url:null,cliparts:[{id:'clip',name:'Fixture image',asset_url:file('cliparts/clip/file/asset.png'),thumbnail_url:file('cliparts/clip/thumbnail/thumbnail.png')}]}]};
 if(data){response.setHeader('content-type','application/json');response.end(JSON.stringify(data));return;}
 const bytes=base.endsWith('font.ttf')?font:base.endsWith('font.ttc')?collection:base.endsWith('.svg')?svg:base.endsWith('.png')?png:null;
 if(!bytes){response.writeHead(404);response.end();return;}
 response.setHeader('content-type',base.endsWith('.ttf')?'font/ttf':base.endsWith('.ttc')?'font/collection':base.endsWith('.svg')?'image/svg+xml':'image/png');
 response.end(bytes);
});
await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));gatewayOrigin=`http://127.0.0.1:${gateway.address().port}`;
process.env.PRINTINE_API_BASE_URL=gatewayOrigin;process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY='07'.repeat(32);
const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));
const cache=new Map();
function load(file){
 if(cache.has(file))return cache.get(file).exports;
 const mod=new Module(file);cache.set(file,mod);const require=createRequire(file);
 mod.require=id=>{
  if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
  const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id.endsWith('.ts')?id:id+'.ts');
  if(path===resolve('lib/server/db.ts'))return {getDb:()=>db,databasePath:()=>join(temp,'unused.sqlite')};
  if(path===resolve('lib/server/auth.ts'))return {customerFromRequest:()=>null};
  return load(path);
 };
 mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);return mod.exports;
}
const printine=load(resolve('lib/server/printine.ts')),assets=load(resolve('lib/server/editor-assets.ts'));
db.prepare('INSERT INTO printine_connection VALUES(1,?,?,?,?,?,?,1)').run(printine.protectCredential(key),'test','app','workspace','development',JSON.stringify(['assets:read']));
db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at)
 VALUES('product','model','full_custom','model',1,'app','development','Fixture','fixture','published',1,1);
 INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('variant','product','size','One','TEST',1000)`);
db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at)
 VALUES('draft','guest',?,'product','variant','model',1,'app','development','[]','{}',1,1,1)`).run(createHash('sha256').update(token).digest('hex'));
const browserSource=`import React from 'react';import {createRoot} from 'react-dom/client';
import {PrintineDesigner} from '@printine/pod-editor';import {editorLibraryAdapters} from './lib/editor-assets-client.ts';
import {fabric} from ${JSON.stringify(sdkRequire.resolve('fabric'))};
import '@printine/pod-editor/styles.css';
const status=document.querySelector('#status');const adapters=editorLibraryAdapters(message=>{status.textContent=message;});
if(location.pathname==='/sdk'){
 const mask='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="white"/></svg>');
 createRoot(document.getElementById('root')).render(React.createElement(PrintineDesigner,{productId:'variant',basePlateId:'model',assetBaseUrl:location.origin,apiBaseUrl:location.origin,
 basePlate:{id:'model',areas:[{id:'front',name:'front',display_name:'Front',image:mask,width:500,height:500,is_default:1}],renders:[]},initialDesignData:{},productInfo:{title:'Isolated editor fixture'},adapters:{library:adapters},locale:'en-US',onError:error=>{status.textContent=error.message;},onSave:()=>{},onClose:()=>{location.href='/report';}}));
}else{
 document.getElementById('run').onclick=async()=>{try{
 const fonts=await adapters.fonts.list();const face=new FontFace(fonts[0].family,'url('+fonts[0].files[0].url+')');document.fonts.add(await face.load());
 const shapes=await adapters.shapes.list({page:1,pageSize:30}),categories=await adapters.clipart.listCategories();
 const objects=await new Promise((resolve,reject)=>fabric.loadSVGFromURL(shapes.items[0].url,(objects,options)=>objects.length?resolve(fabric.util.groupSVGElements(objects,options)):reject(Error('SVG did not load'))));
 const canvas=new fabric.StaticCanvas('canvas',{width:420,height:200,backgroundColor:'#faf8f2'});objects.set({left:24,top:50});canvas.add(objects);
 canvas.add(new fabric.IText('Printine 演示',{left:124,top:62,fontFamily:fonts[0].family,fontSize:32,fill:'#272720'}));canvas.renderAll();
 const image=await new Promise((resolve,reject)=>fabric.Image.fromURL(categories[0].cliparts[0].url,value=>value?resolve(value):reject(Error('Image did not load'))));canvas.add(image);
 const exported=canvas.toDataURL({format:'png'});if(exported.length<500)throw Error('Canvas export too small');
 const ttc=await fetch(fonts[1].files[0].url);if(!ttc.ok||ttc.headers.get('content-type')!=='font/collection')throw Error('TTC transport failed');
 const ttcBytes=(await ttc.arrayBuffer()).byteLength;
 const report={fontFaceLoaded:face.status==='loaded',svgObjects:objects.type,clipartLoaded:!!image,canvasExportBytes:exported.length,ttcMime:ttc.headers.get('content-type'),ttcBytes};
 await fetch('/qa-results',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(report)});status.textContent='Passed: FontFace, SVG, clipart and canvas export. TTC transport verified.';
 }catch(error){status.textContent='Failed: '+error.message;}}
}`;
const bundle=await build({stdin:{contents:browserSource,resolveDir:process.cwd(),sourcefile:'editor-assets-browser.tsx'},bundle:true,write:true,outdir:temp,format:'esm',platform:'browser',target:'es2022',loader:{'.png':'dataurl','.svg':'dataurl','.woff2':'dataurl','.ttf':'dataurl'},logLevel:'silent'});
void bundle;
const js=readFileSync(join(temp,'stdin.js')),css=readFileSync(join(temp,'stdin.css'));
assert.ok(!js.includes(Buffer.from(key)),'The server key must never enter the browser bundle');
const html=()=>`<!doctype html><html><head><meta charset="utf-8"><title>Isolated public editor assets QA</title><link rel="stylesheet" href="/qa.css"></head><body style="font:16px sans-serif;padding:20px"><h1>Public editor assets · isolated QA</h1><p>No live credentials, customer data or orders.</p><button id="run">Run FontFace and canvas checks</button> <a href="/sdk">Open actual SDK</a> <a href="/report">Request report</a><p id="status" role="status">Ready</p><canvas id="canvas"></canvas><div id="root"></div><script type="module" src="/qa.js"></script></body></html>`;
const shop=createServer(async(request,response)=>{
 const url=new URL(request.url,shopOrigin);requests.push(url.pathname);
 if(url.pathname==='/qa.js'||url.pathname==='/qa.css'){response.setHeader('content-type',url.pathname.endsWith('.js')?'application/javascript':'text/css');response.end(url.pathname.endsWith('.js')?js:css);return;}
 if(url.pathname==='/qa-results'&&request.method==='POST'){let raw='';for await(const chunk of request)raw+=chunk;results=JSON.parse(raw);response.end('ok');console.log(JSON.stringify({browser:results}));return;}
 if(url.pathname==='/report'){response.setHeader('content-type','text/html');response.end('<h1>Isolated SDK request report</h1><pre>'+JSON.stringify({sdk:JSON.parse(readFileSync('node_modules/@printine/pod-editor/package.json','utf8')).version,browser:results,shopRequests:requests.filter(p=>p.startsWith('/api/')),upstreamRequests,assetResponses},null,2)+'</pre>');return;}
 if(url.pathname==='/'||url.pathname==='/sdk'){response.setHeader('content-type','text/html');response.setHeader('set-cookie',`printine_customization_guest=${token}; Path=/; HttpOnly; SameSite=Lax`);response.end(html());return;}
 if(url.pathname.startsWith('/api/v1/editor/')){
  const web=new NextRequest(shopOrigin+request.url,{method:request.method,headers:request.headers});
  const result=url.pathname==='/api/v1/editor/colors'
    ? load(resolve('app/api/v1/editor/colors/route.ts')).GET(web)
    : await assets.proxyEditorAssets(web,url.pathname.slice('/api/v1/editor/'.length).split('/'));
  assetResponses.push({path:url.pathname,status:result.status});
  response.writeHead(result.status,Object.fromEntries(result.headers));if(result.body){const reader=result.body.getReader();for(;;){const chunk=await reader.read();if(chunk.done)break;response.write(Buffer.from(chunk.value));}}response.end();return;
 }
 response.writeHead(404);response.end('Unknown path');
});
await new Promise(resolve=>shop.listen(0,'127.0.0.1',resolve));shopOrigin=`http://127.0.0.1:${shop.address().port}`;process.env.STORE_PUBLIC_ORIGIN=shopOrigin;
writeFileSync('/tmp/printine-editor-browser-url',shopOrigin);
console.log(JSON.stringify({url:shopOrigin,scope:'synthetic assets:read',realOrders:0,sdk:JSON.parse(readFileSync('node_modules/@printine/pod-editor/package.json','utf8')).version}));
async function stop(){await Promise.all([new Promise(resolve=>shop.close(resolve)),new Promise(resolve=>gateway.close(resolve))]);db.close();rmSync(temp,{recursive:true,force:true});process.exit();}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
