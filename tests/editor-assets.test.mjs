import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';
const version='a'.repeat(64),requestId='req_'+'b'.repeat(32);
function fixture(t,{realAuth=false}={}){
 const oldOrigin=process.env.STORE_PUBLIC_ORIGIN;process.env.STORE_PUBLIC_ORIGIN='https://shop.test';
 t.after(()=>{if(oldOrigin===undefined)delete process.env.STORE_PUBLIC_ORIGIN;else process.env.STORE_PUBLIC_ORIGIN=oldOrigin;});
 const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));t.after(()=>db.close());
 const token='test_guest_session_'+'x'.repeat(32),owner=createHash('sha256').update(token).digest('hex');
 db.exec(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,slug,status,created_at,updated_at)
  VALUES('product','model','full_custom','model',2,'app','development','Test','test','published',1,1);
  INSERT INTO store_product_variants(id,product_id,source_variant_id,title,sku,price_cents) VALUES('variant','product','size','One','TEST',1000);
  INSERT INTO printine_connection VALUES(1,'encrypted-secret','test','app','ws','development','["assets:read"]',1);`);
 db.prepare(`INSERT INTO customization_drafts(id,owner_kind,owner_id,product_id,variant_id,model_id,model_version,app_id,environment,placement_ids_json,design_reference_json,revision,created_at,updated_at)
  VALUES('draft','guest',?,'product','variant','model',2,'app','development','[]','{}',1,1,1)`).run(owner);
 const state={connection:{connected:true,appId:'app',environment:'development',apiBaseUrl:'https://api.printine.dev',scopes:['assets:read']},calls:[],reply:()=>Response.json({success:true,data:[]}),customer:null};
 class PrintineApiError extends Error{constructor(message,status,requestId,code){super(message);this.status=status;this.requestId=requestId;this.code=code;}}
 const cache=new Map();
 function load(file){
  if(cache.has(file))return cache.get(file).exports;
  const mod=new Module(file);cache.set(file,mod);const require=createRequire(file);
  mod.require=id=>{
   if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
   const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id.endsWith('.ts')?id:id+'.ts');
   if(path===resolve('lib/server/db.ts'))return {getDb:()=>db};
   if(path===resolve('lib/server/auth.ts')&&!realAuth)return {customerFromRequest:()=>state.customer};
   if(path===resolve('lib/server/printine.ts'))return {PrintineApiError,apiBaseUrl:()=>state.connection.apiBaseUrl,connectionStatus:()=>state.connection,
    printineRequest:async(path,init)=>{state.calls.push({path,init});return state.reply(path,init);}};
   return load(path);
  };
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
  return mod.exports;
 }
 const api=load(resolve('lib/server/editor-assets.ts'));
 const file=(kind='shapes',action='file',name='asset.svg')=>`https://api.printine.dev/api/v1/editor/${kind}/item/${action}/${name}?v=${version}`;
 const request=(path,extra={})=>new NextRequest('https://shop.test'+path,{headers:{cookie:`printine_customization_guest=${token}`,...extra}});
 const get=path=>{const url=new URL(path,'https://shop.test');return api.proxyEditorAssets(request(path),url.pathname.slice('/api/v1/editor/'.length).split('/'));};
 return {api,db,state,load,request,get,file,owner,token,PrintineApiError};
}

test('full fonts and nested categories preserve legacy fields, file suffixes, v and optional pagination',async t=>{
 const f=fixture(t),font=`https://api.printine.dev/api/v1/editor/fonts/family/variants/regular/file/font.ttc?v=${version}`;
 const variants=[{id:'regular',name:'Regular',weight:400,style:'normal',format:'ttf',url:font}];
 f.state.reply=()=>Response.json({success:true,data:[{id:'family',name:'Font',slug:'font',preview_text:'Test',variants}]});
 const response=await f.get('/api/v1/editor/fonts'),data=await response.json();
 assert.equal(response.status,200);assert.equal(data.pagination,undefined);assert.equal(data.data[0].variants[0].format,'ttf');
 assert.equal(data.data[0].variants[0].url,`https://shop.test/api/v1/editor/fonts/family/variants/regular/file/font.ttc?v=${version}`);
 assert.equal(f.state.calls[0].path,'/api/v1/editor/fonts');
 f.state.reply=()=>Response.json({success:true,data:[{id:'category',name:'Cats',slug:'cats',thumbnail_url:null,cliparts:[{id:'item',name:'Cat',asset_url:f.file('cliparts','file','asset.png'),thumbnail_url:f.file('cliparts','thumbnail','thumbnail.webp')}]}]});
 const cats=await (await f.get('/api/v1/editor/clipart-categories')).json();assert.equal(cats.pagination,undefined);
 assert.equal(cats.data[0].thumbnail_url,null);assert.ok(cats.data[0].cliparts[0].asset_url.startsWith('https://shop.test/'));
 assert.equal(new URL(cats.data[0].cliparts[0].thumbnail_url).search,`?v=${version}`);
});

test('shape tags, category metadata and total_pages stay intact; explicit query reaches only the fixed route',async t=>{
 const f=fixture(t),pagination={page:2,limit:30,total:45,total_pages:2};
 f.state.reply=()=>Response.json({success:true,data:[{id:'item',name:'Star',tags:[{id:'tag',name:'Geometry',slug:'geometry'}],asset_url:f.file(),thumbnail_url:f.file('shapes','thumbnail','thumbnail.png')}],pagination});
 const data=await (await f.get('/api/v1/editor/shapes?page=2&limit=30&search=Star')).json();assert.deepEqual(data.pagination,pagination);assert.deepEqual(data.data[0].tags,[{id:'tag',name:'Geometry',slug:'geometry'}]);
 assert.equal(f.state.calls[0].path,'/api/v1/editor/shapes?page=2&limit=30&search=Star');
 f.state.reply=()=>Response.json({success:true,data:[],pagination:{page:1,limit:30,total:0,total_pages:1}});
 assert.equal((await (await f.get('/api/v1/editor/cliparts?category_id=cats')).json()).pagination.total_pages,1);
 const route=f.load(resolve('app/api/v1/editor/[...path]/route.ts'));
 await route.GET(f.request('/api/v1/editor/fonts'),{params:Promise.resolve({path:['fonts']})});assert.equal(f.state.calls.at(-1).path,'/api/v1/editor/fonts');assert.equal(route.HEAD().status,405);
});

test('binary files stream before completion with exact bytes/MIME, without internal headers or browser credentials',async t=>{
 const f=fixture(t),first=new Uint8Array([116,116,99,102,1,2,3]),last=new Uint8Array([4,5,6]);let source;
 f.state.reply=()=>new Response(new ReadableStream({start(controller){source=controller;controller.enqueue(first);}}),{headers:{'content-type':'font/collection','set-cookie':'leak=secret','authorization':'Bearer upstream-secret','x-printine-app-id':'private','location':'https://evil.test'}});
 const path=`/api/v1/editor/fonts/family/variants/regular/file/font.ttc?v=${version}`;
 const response=await f.api.proxyEditorAssets(f.request(path,{'x-request-id':'untrusted-client-id'}),path.slice('/api/v1/editor/'.length).split('?')[0].split('/'));
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'font/collection');assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 for(const name of ['set-cookie','authorization','x-printine-app-id','location'])assert.equal(response.headers.get(name),null);
 assert.equal(f.state.calls[0].init.method,'GET');assert.equal(f.state.calls[0].init.redirect,'manual');assert.equal(f.state.calls[0].init.headers,undefined);assert.equal(f.state.calls[0].init.signal.aborted,false);
 const reader=response.body.getReader();assert.deepEqual((await reader.read()).value,first);source.enqueue(last);source.close();assert.deepEqual((await reader.read()).value,last);assert.equal((await reader.read()).done,true);
 for(const [filename,mime,bytes] of [['asset.svg','image/svg+xml',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],['asset.png','image/png',new Uint8Array([137,80,78,71,13,10,26,10])]]){
  f.state.reply=()=>new Response(bytes,{headers:{'content-type':mime}});const r=await f.get(`/api/v1/editor/cliparts/item/file/${filename}?v=${version}`);assert.equal(r.headers.get('content-type'),mime);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),new Uint8Array(bytes));
 }
});

test('missing sessions, forged guest cookies, other Apps/environments and unpublished products cannot read assets',async t=>{
 const f=fixture(t);
 assert.equal((await f.api.proxyEditorAssets(f.request('/api/v1/editor/fonts',{authorization:'forged'}),['fonts'])).status,401);
 for(const name of ['x-printine-app-id','x-printine-workspace-id','x-printine-service-token','x-printine-scopes'])assert.equal((await f.api.proxyEditorAssets(f.request('/api/v1/editor/fonts',{[name]:'forged'}),['fonts'])).status,403);
 assert.equal((await f.api.proxyEditorAssets(new NextRequest('https://shop.test/api/v1/editor/fonts'),['fonts'])).status,401);
 assert.equal((await f.api.proxyEditorAssets(f.request('/api/v1/editor/fonts',{cookie:'printine_customization_guest='+'z'.repeat(43)}),['fonts'])).status,401);
 for(const key of ['appId','environment']){const old=f.state.connection[key];f.state.connection[key]='other';assert.equal((await f.get('/api/v1/editor/fonts')).status,401);f.state.connection[key]=old;}
 f.db.exec("UPDATE store_products SET status='draft'");assert.equal((await f.get('/api/v1/editor/fonts')).status,401);assert.equal(f.state.calls.length,0);
});

test('missing connection/scope and upstream 401/403/503 retain status and cleaned request_id without leaking messages',async t=>{
 const f=fixture(t);f.state.connection.connected=false;assert.equal((await f.get('/api/v1/editor/fonts')).status,409);f.state.connection.connected=true;
 f.state.connection.scopes=['models:read','designs:read'];const scope=await f.get('/api/v1/editor/fonts');assert.equal(scope.status,403);assert.match((await scope.json()).error.message,/assets:read.*Rotate.*immediately revokes/);assert.equal(f.state.calls.length,0);
 f.state.connection.scopes=['assets:read'];
 for(const status of [401,403,503,404]){
  f.state.reply=()=>{throw new f.PrintineApiError('Bearer secret_key Cookie employee_service_token',status,requestId,'INSUFFICIENT_SCOPE');};
  const response=await f.get('/api/v1/editor/fonts'),body=await response.json();assert.equal(response.status,status);assert.equal(body.request_id,requestId);assert.equal(body.error.code,'INSUFFICIENT_SCOPE');assert.ok(!JSON.stringify(body).includes('secret_key'));
 }
 f.state.reply=()=>{throw new f.PrintineApiError('sensitive',503,'Bearer credential\ninternal');};assert.equal((await (await f.get('/api/v1/editor/fonts')).json()).request_id,undefined);
});

test('URL, path/query, cross-origin and mutation attacks never become an open proxy',async t=>{
 const f=fixture(t);
 for(const parts of [['fonts','..'],['fonts','%2e%2e'],['fonts','%252f'],['admin'],['uploads'],['fonts','x','variants','y','file','../../font.ttf'],['cliparts','x','file','private.png']])assert.throws(()=>f.api.editorAssetPath(parts,new URLSearchParams({v:version})));
 for(const query of ['page=0','page=1.5','limit=101','page=10001','url=https://evil.test','app_id=other','page=1&page=2','v='+version,'search='+('x'.repeat(101))])assert.equal((await f.get('/api/v1/editor/fonts?'+query)).status,400);
 for(const value of ['https://api.printine.dev.evil.test/api/v1/editor/cliparts/x/file/asset.png?v='+version,'https://user:secret@api.printine.dev/api/v1/editor/cliparts/x/file/asset.png?v='+version,'https://api.printine.dev/api/v1/editor/uploads/x/file/asset.png?v='+version,'https://api.printine.dev/api/v1/editor/fonts','https://api.printine.dev/api/v1/editor/cliparts/x/file/asset.png?v='+version+'&token=secret'])assert.throws(()=>f.api.gatewayAssetUrl(value,'https://shop.test'));
 assert.equal((await f.api.proxyEditorAssets(new NextRequest('https://host-header-forged.test/api/v1/editor/fonts',{headers:{cookie:`printine_customization_guest=${f.token}`}}),['fonts'])).status,403);
 assert.equal((await f.api.proxyEditorAssets(f.request('/api/v1/editor/fonts',{origin:'https://evil.test'}),['fonts'])).status,403);
 assert.equal((await f.api.proxyEditorAssets(new NextRequest('https://shop.test/api/v1/editor/fonts',{method:'POST'}),['fonts'])).status,405);assert.equal(f.state.calls.length,0);
});

test('old v returns upstream 404; conflicting TTC MIME and oversized or invalid catalogs fail closed',async t=>{
 const f=fixture(t);f.state.reply=()=>{throw new f.PrintineApiError('stale',404);};assert.equal((await f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${'c'.repeat(64)}`)).status,404);
 f.state.reply=()=>new Response('ttc',{headers:{'content-type':'font/ttf'}});assert.equal((await f.get(`/api/v1/editor/fonts/a/variants/b/file/font.ttc?v=${version}`)).status,502);
 f.state.reply=()=>new Response('big',{headers:{'content-type':'image/png','content-length':String(25*1024*1024+1)}});assert.equal((await f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`)).status,413);
 for(const value of [{data:[]},{success:true,data:[],pagination:{page:1,total:0,totalPages:1}},{success:true,data:[{name:'Bad',variants:[{url:'https://evil.test/secret'}]}]}]){
  f.state.reply=()=>Response.json(value);assert.equal((await f.get('/api/v1/editor/fonts')).status,502);
 }
});

test('rate limits are per owner and shop, reset in a minute, and settings never fabricate a Gateway success',async t=>{
 const f=fixture(t);const now=Date.now();t.mock.method(Date,'now',()=>now);
 for(let i=0;i<30;i++)assert.equal((await f.get('/api/v1/editor/fonts')).status,200);
 assert.equal((await f.get('/api/v1/editor/fonts')).status,429);assert.equal(f.state.calls.length,30);
 t.mock.method(Date,'now',()=>now+60001);assert.equal((await f.get('/api/v1/editor/fonts')).status,200);
 const response=await f.get('/api/v1/editor/settings');assert.equal(response.status,404);assert.equal(f.state.calls.length,31);
});

test('connection changes during read cannot serve a different App and raster imports use the protected same-App Gateway path',async t=>{
 const f=fixture(t);f.state.reply=()=>{f.db.exec("UPDATE printine_connection SET encrypted_key='changed'");return Response.json({success:true,data:[]});};assert.equal((await f.get('/api/v1/editor/fonts')).status,409);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64');
 f.state.reply=()=>new Response(png,{headers:{'content-type':'image/png'}});
 const cliparts=f.load(resolve('lib/server/design-cliparts.ts'));
 const source=`https://shop.test/api/v1/editor/cliparts/item/file/asset.png?v=${version}`,image={type:'image',src:source,originSrc:source,fullSizeSrc:source},data={front:{objects:[image,{type:'path',path:[['M',.123456789,2]]}]}};
 await cliparts.archiveDesignCliparts({kind:'guest',id:f.owner},data,'https://shop.test');assert.match(image.src,/^\/api\/store\/customization-images\//);assert.equal(image.printineOriginalSource,source);assert.equal(image.fullSizeSrc,image.src);
 const bytes=f.db.prepare('SELECT bytes FROM customization_images').get().bytes;assert.deepEqual(Buffer.from(bytes),png);assert.equal(f.state.calls.at(-1).path,`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`);assert.deepEqual(data.front.objects[1].path,[['M',.123456789,2]]);
});


test('active file reads hold bounded concurrency until completion or cancellation, including dishonest size headers',async t=>{
 const f=fixture(t);f.state.reply=()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1]));}}),{headers:{'content-type':'image/png'}});
 const responses=[];
 for(let n=0;n<12;n++)responses.push(await f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`));
 assert.ok(responses.every(r=>r.status===200));
 const queued=f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`);await new Promise(resolve=>setImmediate(resolve));assert.equal(f.state.calls.length,12);
 await responses[0].body.cancel();const resumed=await queued;assert.equal(resumed.status,200);assert.equal(f.state.calls.length,13);
 await Promise.all([...responses.slice(1),resumed].map(r=>r.body.cancel()));
 f.state.reply=()=>new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/png'}});
 const next=await f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`);assert.equal(next.status,200);await next.arrayBuffer();
 f.state.reply=()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(25*1024*1024));controller.enqueue(new Uint8Array([1]));controller.close();}}),{headers:{'content-type':'image/png','content-length':'1'}});
 const big=await f.get(`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`);await assert.rejects(big.arrayBuffer(),/25 MiB/);
});

test('authenticated customers require an owned published editing context too',async t=>{
 const f=fixture(t);f.db.exec("INSERT INTO customers(id,first_name,last_name,email,created_at,updated_at) VALUES('customer','Test','Customer','test@example.test',1,1)");
 f.state.customer={id:'customer'};
 const request=new NextRequest('https://shop.test/api/v1/editor/fonts');assert.equal((await f.api.proxyEditorAssets(request,['fonts'])).status,401);
 f.db.exec("UPDATE customization_drafts SET owner_kind='customer',owner_id='customer'");
 assert.equal((await f.api.proxyEditorAssets(request,['fonts'])).status,200);
});


test('Next loopback normalization keeps the configured file-link origin while wrong Host cannot select it',async t=>{
 const f=fixture(t);process.env.STORE_PUBLIC_ORIGIN='http://127.0.0.1:3020';
 const request=new NextRequest('http://127.0.0.1:3020/api/v1/editor/fonts',{headers:{host:'127.0.0.1:3020',cookie:`printine_customization_guest=${f.token}`}});
 assert.equal((await f.api.proxyEditorAssets(request,['fonts'])).status,200);
 const wrong=new NextRequest('http://127.0.0.1:3020/api/v1/editor/fonts',{headers:{host:'other.test',cookie:`printine_customization_guest=${f.token}`}});
 assert.equal((await f.api.proxyEditorAssets(wrong,['fonts'])).status,403);
});


test('unsupported public raster originals fail during save instead of leaving an unowned reference for checkout',async t=>{
 const f=fixture(t),cliparts=f.load(resolve('lib/server/design-cliparts.ts'));
 for(const source of [`https://shop.test/api/v1/editor/cliparts/item/file/asset.gif?v=${version}`,`https://shop.test/api/v1/editor/cliparts/item/file/asset.png`, `https://other.test/api/v1/editor/cliparts/item/file/asset.png?v=${version}`])
  await assert.rejects(cliparts.archiveDesignCliparts({kind:'guest',id:f.owner},{front:{objects:[{type:'image',src:source}]}},'https://shop.test'),/cannot be archived/);
 assert.equal(f.state.calls.length,0);
});


test('a cancelled waiting read never reaches Gateway or consumes a permit',async t=>{
 const f=fixture(t);f.state.reply=()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1]));}}),{headers:{'content-type':'image/png'}});
 const path=`/api/v1/editor/cliparts/item/file/asset.png?v=${version}`,responses=[];
 for(let n=0;n<12;n++)responses.push(await f.get(path));
 const controller=new AbortController(),request=new NextRequest('https://shop.test'+path,{signal:controller.signal,headers:{cookie:`printine_customization_guest=${f.token}`}});
 const queued=f.api.proxyEditorAssets(request,path.slice('/api/v1/editor/'.length).split('?')[0].split('/'));await new Promise(resolve=>setImmediate(resolve));controller.abort();
 assert.equal((await queued).status,408);assert.equal(f.state.calls.length,12);await Promise.all(responses.map(r=>r.body.cancel()));
});


// Use the real account/token verifier and an isolated SQLite database here.
function nativeFixture(t) {
 const f=fixture(t,{realAuth:true});
 for(const id of ['alice','bob'])f.db.prepare(`INSERT INTO customers
  (id,first_name,last_name,email,created_at,updated_at) VALUES(?,?,?,?,1,1)`)
  .run(id,id,'Buyer',`${id}@example.invalid`);
 const tokens=f.load(resolve('lib/server/app-tokens.ts'));
 const auth=f.load(resolve('lib/server/auth.ts'));
 const pair=tokens.createAppSession('alice');
 const read=(path,authorization=`Bearer ${pair.accessToken}`,headers={})=>{
  const url=new URL(path,'https://shop.test');
  const request=new NextRequest(url,{headers:{authorization,...headers}});
  return f.api.proxyEditorAssets(request,url.pathname.slice('/api/v1/editor/'.length).split('/'));
 };
 const ownDraft=()=>f.db.exec("UPDATE customization_drafts SET owner_kind='customer',owner_id='alice'");
 return {...f,tokens,auth,pair,read,ownDraft};
}

test('real native Bearer reads lists and files only with its owned draft; credentials never reach Gateway',async t=>{
 const f=nativeFixture(t);f.ownDraft();
 for(const kind of ['fonts','shapes','clipart-categories','cliparts']) {
  const response=await f.read(`/api/v1/editor/${kind}`);
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{success:true,data:[]});
 }
 const bytes=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
 f.state.reply=()=>new Response(bytes,{headers:{'content-type':'image/svg+xml'}});
 const response=await f.read(`/api/v1/editor/shapes/item/file/asset.svg?v=${version}`);
 assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
 assert.equal(response.headers.get('authorization'),null);assert.equal(response.headers.get('set-cookie'),null);
 for(const call of f.state.calls) {
  assert.equal(call.init.headers,undefined);assert.equal(call.init.redirect,'manual');
  assert.ok(!JSON.stringify(call).includes(f.pair.accessToken));
 }
});

test('native authentication never falls back to valid browser or guest cookies',async t=>{
 const f=nativeFixture(t),browser=f.auth.createCustomerSession('alice');f.ownDraft();
 const headers={cookie:`printine_customer_session=${browser.token}; printine_customization_guest=${f.token}`};
 const cases=['Basic invalid','Bearer invalid',`Bearer pat_${'z'.repeat(43)}`,`Bearer ${f.pair.refreshToken}`,`Bearer ${browser.token}`];
 for(const value of cases)assert.equal((await f.read('/api/v1/editor/fonts',value,headers)).status,401);
 f.db.prepare('UPDATE customer_app_tokens SET access_expires_at=0').run();
 assert.equal((await f.read('/api/v1/editor/fonts',undefined,headers)).status,401);
 const rotated=f.tokens.refreshAppSession(f.pair.refreshToken).tokens;
 assert.equal((await f.read('/api/v1/editor/fonts')).status,401);
 assert.equal((await f.read('/api/v1/editor/fonts',`Bearer ${rotated.accessToken}`)).status,200);
 f.tokens.revokeAppAccessToken(rotated.accessToken);
 assert.equal((await f.read('/api/v1/editor/fonts',`Bearer ${rotated.accessToken}`,headers)).status,401);
 const disabled=f.tokens.createAppSession('alice');f.db.exec("UPDATE customers SET status='disabled' WHERE id='alice'");
 assert.equal((await f.read('/api/v1/editor/fonts',`Bearer ${disabled.accessToken}`,headers)).status,401);
 assert.equal(f.state.calls.length,1);
});

test('real browser and guest cookies retain access without native Authorization',async t=>{
 const f=nativeFixture(t);
 assert.equal((await f.get('/api/v1/editor/fonts')).status,200);
 f.ownDraft();const browser=f.auth.createCustomerSession('alice');
 const request=new NextRequest('https://shop.test/api/v1/editor/fonts',{headers:{
  cookie:`printine_customer_session=${browser.token}`,origin:'https://shop.test','sec-fetch-site':'same-origin'}});
 assert.equal((await f.api.proxyEditorAssets(request,['fonts'])).status,200);
});

test('valid native Bearer still cannot bypass owner, App/environment, publication or scope checks',async t=>{
 const f=nativeFixture(t);
 // A token alone cannot use the fixture guest's draft.
 assert.equal((await f.read('/api/v1/editor/fonts')).status,401);
 f.ownDraft();const bob=f.tokens.createAppSession('bob');
 assert.equal((await f.read('/api/v1/editor/fonts',`Bearer ${bob.accessToken}`)).status,401);
 for(const key of ['appId','environment']) {
  const old=f.state.connection[key];f.state.connection[key]='other';
  assert.equal((await f.read('/api/v1/editor/fonts')).status,401);f.state.connection[key]=old;
 }
 f.db.exec("UPDATE store_products SET status='draft'");
 assert.equal((await f.read('/api/v1/editor/fonts')).status,401);
 f.db.exec("UPDATE store_products SET status='published'");f.state.connection.scopes=[];
 assert.equal((await f.read('/api/v1/editor/fonts')).status,403);assert.equal(f.state.calls.length,0);
});

test('browser Bearer requests and Printine identity headers remain rejected with a valid native token',async t=>{
 const f=nativeFixture(t);f.ownDraft();
 for(const headers of [
  {origin:'https://shop.test'}, {origin:'https://evil.test'}, {'sec-fetch-site':'same-origin'},
  {'sec-fetch-site':'none'}, {'sec-fetch-site':'cross-site'},
  ...['x-printine-app-id','x-printine-workspace-id','x-printine-service-token','x-printine-scopes']
   .map(name=>({[name]:'forged'})),
 ])assert.equal((await f.read('/api/v1/editor/fonts',undefined,headers)).status,403);
 assert.equal(f.state.calls.length,0);
});

test('native reads recheck draft ownership after the upstream response arrives',async t=>{
 const f=nativeFixture(t);f.ownDraft();
 f.state.reply=()=>{
  f.db.exec('DELETE FROM customization_drafts');return Response.json({success:true,data:[]});
 };
 assert.equal((await f.read('/api/v1/editor/fonts')).status,401);
 assert.equal(f.state.calls.length,1);
});
