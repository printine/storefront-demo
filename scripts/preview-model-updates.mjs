// Local browser acceptance using actual admin components/routes and an isolated
// in-memory database. No .dev.vars, real credentials, network or production writes.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { NextRequest } from 'next/server.js';
import { createModelVersionFixture } from '../tests/helpers/model-version-fixture.mjs';
const cleanupTasks=[];
const f=createModelVersionFixture({after:fn=>cleanupTasks.push(fn)}), token='isolated-model-updates-browser-owner';
f.db.prepare("INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES('qa','Local QA','qa@example.invalid','unused','owner','active',1,1)").run();
f.db.prepare("INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,'qa',1,?)").run(createHash('sha256').update(token).digest('hex'),Math.floor(Date.now()/1000)+3600);
function clone(id,title,sourceKind='model') {
 const row={...f.db.prepare("SELECT * FROM store_products WHERE id='product'").get(),id,slug:id,title,source_kind:sourceKind,customization_mode:sourceKind==='model'?'full_custom':'standard',source_version:sourceKind==='model'?2:null,source_app_id:sourceKind==='model'?'app':null,source_environment:sourceKind==='model'?'development':null,source_id:sourceKind==='model'?id+'-model':null,source_model_id:sourceKind==='model'?id+'-model':null};
 const keys=Object.keys(row);f.db.prepare(`INSERT INTO store_products (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).run(...Object.values(row));
 const variant={...f.db.prepare("SELECT * FROM store_product_variants WHERE id='variant'").get(),id:id+'-variant',product_id:id,sku:'SKU-'+id};
 const fields=Object.keys(variant);f.db.prepare(`INSERT INTO store_product_variants (${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')})`).run(...Object.values(variant));
}
clone('blocked','Template with removed specification');clone('single','Another customizable product');clone('manual','Plain shop mug','manual');
f.state.versions[3].placements[0].widthMm=120;
f.state.versions[3].variants.push({id:'large',name:'Large',optionValues:{Size:'Large'}});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64');
f.state.response=async path=>{
 const url=new URL(path,'https://fixture.invalid'),id=url.pathname.split('/')[3];
 if(url.pathname.includes('/assets/')||url.pathname.includes('/media/'))return new Response(png,{headers:{'content-type':'image/png'}});
 const snapshot=structuredClone(f.state.versions[Number(url.searchParams.get('version'))||f.state.latest]);
 snapshot.id=id;
 if(id==='blocked-model'&&snapshot.version===3)snapshot.variants=[];
 return Response.json({...snapshot,...(!url.pathname.endsWith('/manifest')?{publishedVersion:f.state.latest}:{})});
};
const frozenBefore={draft:f.db.prepare("SELECT * FROM customization_drafts").get(),order:f.db.prepare("SELECT * FROM demo_orders").get()};
const temp=mkdtempSync(join(tmpdir(),'printine-model-updates-ui-')),require=createRequire(import.meta.url),build=createRequire(require.resolve('wrangler/package.json'))('esbuild').build;
writeFileSync(join(temp,'navigation.js'),`export function useRouter(){return {push:p=>location.href=p,refresh:()=>location.reload()}};export function useSearchParams(){return new URLSearchParams(location.search)};export function usePathname(){return location.pathname}`);
writeFileSync(join(temp,'link.js'),`import React from 'react';export default function Link(p){return React.createElement('a',p)}`);
const source=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import ProductsPage from './app/(admin)/admin/(protected)/products/page.tsx';
import{StoreProductEditor}from'./components/admin/StoreProductEditor.tsx';
import{AdminWriteContext}from'./components/admin/AdminAccess.tsx';
function App(){const[proof,setProof]=useState(null);const id=location.pathname.match(/^\\/admin\\/products\\/([^/]+)$/)?.[1];return React.createElement(AdminWriteContext.Provider,{value:true},React.createElement('main',null,
React.createElement('div',{className:'qa-nav'},React.createElement('a',{href:'/admin/products'},'Product library'),React.createElement('button',{className:'btn',onClick:async()=>setProof(await(await fetch('/qa-proof')).json())},'Verify preserved data')),
id?React.createElement(StoreProductEditor,{id}):React.createElement(ProductsPage),proof?React.createElement('pre',{id:'qa-proof'},JSON.stringify(proof,null,2)):null));}createRoot(document.querySelector('#root')).render(React.createElement(App));`;
await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'esm',platform:'browser',jsx:'automatic',target:'es2022',outfile:join(temp,'app.js'),alias:{react:dirname(require.resolve('react/package.json')),'react-dom':dirname(require.resolve('react-dom/package.json')),'next/navigation':join(temp,'navigation.js'),'next/link':join(temp,'link.js')},define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},logLevel:'silent'});
const updates=f.load(resolve('app/api/admin/products/model-updates/route.ts')),products=f.load(resolve('app/api/admin/products/route.ts')),product=f.load(resolve('app/api/admin/products/[id]/route.ts'));
const media=f.load(resolve('app/api/admin/products/[id]/media/route.ts')),details=f.load(resolve('app/api/admin/products/[id]/model-details/route.ts'));
const css=readFileSync('app/admin-globals.css','utf8').replace('@import "tailwindcss";','');
let origin;
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,origin),headers=new Headers(req.headers);headers.delete('cookie');
  if((req.headers.cookie||'').includes('printine_model_updates_qa='+token))headers.set('cookie','printine_admin_session='+token);
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks);
  const request=new NextRequest(url,{method:req.method,headers,...(bytes.length?{body:bytes.toString()}: {})});
  const id=url.pathname.match(/^\/api\/admin\/products\/([^/]+)(?:\/(?:media|model-details))?$/)?.[1],context={params:Promise.resolve({id})};
  let response;
  if(url.pathname==='/api/admin/products/model-updates')response=req.method==='GET'?await updates.GET(request):await updates.POST(request);
  else if(url.pathname==='/api/admin/products')response=await products.GET(request);
  else if(id&&url.pathname.endsWith('/media'))response=await media.GET(request,context);
  else if(id&&url.pathname.endsWith('/model-details'))response=await details.GET(request,context);
  else if(id)response=req.method==='PATCH'?await product.PATCH(request,context):await product.GET(request,context);
  else if(url.pathname==='/api/admin/categories')response=Response.json({categories:[]});
  else if(url.pathname==='/api/admin/collections')response=Response.json({collections:[]});
  else if(url.pathname==='/api/admin/me')response=Response.json({user:{id:'qa',role:'owner',name:'Local QA'}});
  else if(/\/(cover|printine\/images|product-media)\b/.test(url.pathname))response=new Response(png,{headers:{'content-type':'image/png'}});
  else if(url.pathname==='/app.js')response=new Response(readFileSync(join(temp,'app.js')),{headers:{'content-type':'application/javascript'}});
  else if(url.pathname==='/style.css')response=new Response(css,{headers:{'content-type':'text/css'}});
  else if(url.pathname==='/qa-proof')response=Response.json({versions:Object.fromEntries(f.db.prepare('SELECT id,source_version FROM store_products').all().map(p=>[p.id,p.source_version])),draftUnchanged:JSON.stringify(f.db.prepare('SELECT * FROM customization_drafts').get())===JSON.stringify(frozenBefore.draft),orderUnchanged:JSON.stringify(f.db.prepare('SELECT * FROM demo_orders').get())===JSON.stringify(frozenBefore.order),oldDraftVersion:f.db.prepare('SELECT model_version FROM customization_drafts').get().model_version,orderItems:JSON.parse(f.db.prepare('SELECT items_json FROM demo_orders').get().items_json),sku:f.products.getProduct('product').variants[0].sku,priceCents:f.products.getProduct('product').variants[0].priceCents,addedVariants:f.products.getProduct('product').variants.filter(v=>v.sourceVariantId==='large').map(v=>({status:v.status,priceCents:v.priceCents})),upstreamRequests:f.state.requests.length});
  else if(url.pathname.startsWith('/api/'))response=new Response('Unknown fixture route',{status:404});
  else response=new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local template update acceptance</title><link rel="stylesheet" href="/style.css"><style>body{margin:0;background:#f4f6f6}main{max-width:1280px;margin:28px auto;padding:0 24px}.qa-nav{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:20px}.qa-nav a{color:#7462b1}#qa-proof{background:white;padding:20px;overflow:auto}.content{padding:0}</style><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,{headers:{'content-type':'text/html','set-cookie':`printine_model_updates_qa=${token}; Path=/; HttpOnly; SameSite=Lax`}});
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(error){console.error(error);res.writeHead(500);res.end('Isolated acceptance failed');}
});
server.listen(18881,'127.0.0.1',()=>{origin='http://localhost:18881';console.log(origin+'/admin/products');});
const stop=()=>server.close(()=>{cleanupTasks.forEach(fn=>fn());rmSync(temp,{recursive:true,force:true});process.exit(0);});process.once('SIGINT',stop);process.once('SIGTERM',stop);
