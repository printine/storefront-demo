// Local-only QA. Real shop services, API handlers, upgrade component and SDK; synthetic in-memory data.
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {NextRequest} from 'next/server.js';
import {createModelVersionFixture} from '../tests/helpers/model-version-fixture.mjs';
const cleanup=[];const f=createModelVersionFixture({after:fn=>cleanup.push(fn)});
const token='isolated-model-admin',guest='isolated_guest_design_session_'+'x'.repeat(32),draftId='cd_11111111-1111-4111-8111-111111111111';
f.db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('qa','Local QA','qa@example.invalid','unused','owner','active',1,1);
f.db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'qa',1,Math.floor(Date.now()/1000)+3600);
f.owner.id=createHash('sha256').update(guest).digest('hex');
f.db.prepare('UPDATE customization_drafts SET id=?,owner_id=?').run(draftId,f.owner.id);
for(const snapshot of Object.values(f.state.versions)){
 snapshot.placements[0].maskAssetId='mask';snapshot.assetFiles={mask:{fileName:'mask.svg'}};
 snapshot.views=[{id:'front-view',name:'Front',sourceAssetId:'mask',layers:[{id:'bg',role:'background',assetId:'mask',frame:{x:0,y:0,width:500,height:250}},
 {id:'print',role:'printable',placementId:'front',assetId:'mask',frame:{x:0,y:0,width:500,height:250}}]}];
}
const maskSvg='<svg xmlns="http://www.w3.org/2000/svg" width="500" height="250"><rect width="500" height="250" fill="white"/></svg>';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64');
const require=createRequire(import.meta.url),build=createRequire(require.resolve('wrangler/package.json'))('esbuild').build;
const temp=mkdtempSync(join(tmpdir(),'printine-model-version-qa-'));
const source=`import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';
import {ProductModelVersion} from './components/admin/ProductModelVersion.tsx';
import {AdminWriteContext} from './components/admin/AdminAccess.tsx';
import {PrintineDesigner} from '@printine/pod-editor';import '@printine/pod-editor/styles.css';
async function product(){return (await (await fetch('/api/admin/products/product')).json()).product;}
function App(){const [value,setValue]=useState(null),[gallery,setGallery]=useState([]),[proof,setProof]=useState(null);
useEffect(()=>{Promise.all([product(),fetch('/api/admin/products/product/media').then(r=>r.json())]).then(([p,g])=>{setValue(p);setGallery(g.media);});},[]);
if(!value)return React.createElement('p',null,'Loading fixture…');
return React.createElement('section',null,React.createElement('h1',null,value.title),React.createElement('p',null,'Store SKU: '+value.variants[0].sku+' · Price $'+(value.variants[0].priceCents/100).toFixed(2)+' · Compare-at $'+(value.variants[0].compareAtCents/100).toFixed(2)),
React.createElement('div',{className:'box',style:{maxWidth:720}},React.createElement(ProductModelVersion,{key:value.sourceVersion,product:value,onUpgraded:setValue})),
React.createElement('div',{className:'box',style:{maxWidth:720,marginTop:20}},React.createElement('h3',null,'Automatically synchronized gallery'),gallery.map(item=>React.createElement('p',{key:item.id},item.name+' · gallery v'+item.version))),
React.createElement('button',{className:'btn',style:{marginTop:20},onClick:async()=>{setProof(await (await fetch('/qa-proof')).json());}},'Verify original design and order'),proof?React.createElement('pre',null,JSON.stringify(proof,null,2)):null,
React.createElement('p',null,React.createElement('a',{href:'/sdk'},'Open original saved design in actual SDK')));}
if(location.pathname==='/sdk'){
const context=await (await fetch('/api/store/customization-context?productId=product&variantId=variant&draftId=${draftId}')).json();
createRoot(document.querySelector('#root')).render(React.createElement(PrintineDesigner,{productId:'variant',basePlateId:context.modelId,basePlate:context.basePlate,productInfo:context.productInfo,assetBaseUrl:location.origin,apiBaseUrl:location.origin,locale:'en-US',initialDesignData:{front:{objects:[{type:'text',text:'Original v2 design',left:30,top:50,fontSize:32,fill:'#234D3C'}]}},adapters:{library:{fonts:{list:async()=>[]},colors:{list:async()=>[]},shapes:{list:async()=>({items:[],page:1,pageSize:30,total:0})},clipart:{listCategories:async()=>[]}}},onError:error=>{document.querySelector('#status').textContent=error.message;},onSave:()=>{},onClose:()=>{location.href='/';}}));
}else createRoot(document.querySelector('#root')).render(React.createElement(AdminWriteContext.Provider,{value:true},React.createElement(App)));`;
await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'esm',platform:'browser',jsx:'automatic',target:'es2022',outfile:join(temp,'app.js'),alias:{react:dirname(require.resolve('react/package.json')),'react-dom':dirname(require.resolve('react-dom/package.json'))},define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},logLevel:'silent'});
const updatesRoute=f.load(resolve('app/api/admin/products/model-updates/route.ts'));
const route=f.load(resolve('app/api/admin/products/[id]/model-version/route.ts')),contextRoute=f.load(resolve('app/api/store/customization-context/route.ts'));
const styles=readFileSync('app/admin-globals.css','utf8').replace('@import "tailwindcss";','');let origin;
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,origin);let response;
 const headers=new Headers(req.headers);headers.delete('cookie');
 if((req.headers.cookie||'').includes('printine_model_qa='+token))headers.set('cookie',`printine_admin_session=${token}; printine_customization_guest=${guest}`);
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
 const request=new NextRequest(url,{method:req.method,headers,...(body.length?{body:body.toString()}: {})});
 if(url.pathname==='/api/admin/products/model-updates')response=req.method==='POST'?await updatesRoute.POST(request):await updatesRoute.GET(request);
 else if(url.pathname==='/api/admin/products/product/model-version')response=req.method==='POST'?await route.POST(request,{params:Promise.resolve({id:'product'})}):await route.GET(request,{params:Promise.resolve({id:'product'})});
 else if(url.pathname==='/api/admin/products/product')response=Response.json({product:f.products.getProduct('product')});
 else if(url.pathname==='/api/admin/products/product/media')response=Response.json({media:await f.media.productSourceMedia(f.products.getProduct('product'),true)});
 else if(url.pathname==='/api/admin/me')response=Response.json({user:{role:'owner'}});
 else if(url.pathname==='/api/store/customization-context')response=await contextRoute.GET(request);
 else if(url.pathname.startsWith('/api/store/customization-model-assets/'))response=new Response(maskSvg,{headers:{'content-type':'image/svg+xml'}});
 else if(url.pathname==='/api/store/printine-images/product')response=new Response(png,{headers:{'content-type':'image/png'}});
 else if(url.pathname==='/qa-proof'){
  const old=await f.load(resolve('lib/server/customization-drafts.ts')).customizationContextForOwnedDraft([f.owner],draftId,'product','variant');
  response=Response.json({productVersion:f.products.getProduct('product').sourceVersion,savedDesignVersion:old?.context.manifest.version,
   orderItems:JSON.parse(f.db.prepare("SELECT items_json FROM demo_orders WHERE id='order'").get().items_json),storeSku:f.products.getProduct('product').variants[0].sku,priceCents:f.products.getProduct('product').variants[0].priceCents});
 }
 else if(url.pathname==='/app.js'||url.pathname==='/app.css')response=new Response(readFileSync(join(temp,url.pathname.slice(1))),{headers:{'content-type':url.pathname.endsWith('.css')?'text/css':'application/javascript'}});
 else if(url.pathname==='/style.css')response=new Response(styles,{headers:{'content-type':'text/css'}});
 else response=new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated Model version QA</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/style.css"><body><main style="max-width:1000px;margin:auto;padding:32px"><p>LOCAL QA · SYNTHETIC DATA</p><div id="root"></div><p id="status" role="status"></p></main><script type="module" src="/app.js"></script></body></html>',{headers:{'content-type':'text/html; charset=utf-8','set-cookie':`printine_model_qa=${token}; Path=/; HttpOnly; SameSite=Lax`}});
 res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
}catch(error){console.error(error);res.writeHead(500);res.end('Local QA error');}});
server.listen(0,'127.0.0.1',()=>{origin=`http://localhost:${server.address().port}`;console.log(origin);writeFileSync('/tmp/printine-model-version-qa-url',origin);});
const stop=()=>server.close(()=>{cleanup.forEach(fn=>fn());rmSync(temp,{recursive:true,force:true});process.exit(0);});process.once('SIGINT',stop);process.once('SIGTERM',stop);
