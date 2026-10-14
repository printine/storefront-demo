// Local browser QA: actual admin component/API and an isolated synthetic SQLite database.
// Does not open production data, use an App Key, create orders or modify SDK files.
import {createServer} from 'node:http';
import {createRequire,Module} from 'node:module';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';
const require=createRequire(import.meta.url),bundler=createRequire(require.resolve('wrangler/package.json'))('esbuild');
const temp=mkdtempSync(join(tmpdir(),'printine-editor-colors-qa-'));
const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));
const token='isolated-color-qa-session';
db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run('qa','Local QA','qa@example.invalid','unused','owner','active',1,1);
db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'qa',1,Math.floor(Date.now()/1000)+3600);
const cache=new Map();
function load(file) {
 if(cache.has(file))return cache.get(file).exports;
 const mod=new Module(file);cache.set(file,mod);const localRequire=createRequire(file);
 mod.require=id=>{
  if(!id.startsWith('@/')&&!id.startsWith('.'))return localRequire(id);
  const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id+'.ts');
  return path===resolve('lib/server/db.ts')?{getDb:()=>db}:load(path);
 };
 mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
 return mod.exports;
}
const admin=load(resolve('app/api/admin/settings/editor-colors/route.ts')),reader=load(resolve('app/api/v1/editor/colors/route.ts')),auth=load(resolve('lib/server/auth.ts'));
const sdkRoot=process.env.EDITOR_QA_SDK_ROOT ? resolve(process.env.EDITOR_QA_SDK_ROOT) : undefined;
const sdkImport=sdkRoot?`import {PrintineDesigner} from ${JSON.stringify(join(sdkRoot,'dist/index.js'))};import ${JSON.stringify(join(sdkRoot,'dist/style.css'))};`:'';
const sdkRender=sdkRoot?`if(location.pathname==='/sdk'){
 const mask='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="white"/></svg>');
 const library=editorLibraryAdapters(message=>{document.querySelector('#result').textContent=message;});
 library.fonts={list:async()=>[]};library.shapes={list:async()=>({items:[],page:1,pageSize:30,total:0})};library.clipart={listCategories:async()=>[]};
 createRoot(document.querySelector('#root')).render(React.createElement(PrintineDesigner,{productId:'variant',basePlateId:'model',assetBaseUrl:location.origin,apiBaseUrl:location.origin,basePlate:{id:'model',areas:[{id:'front',name:'front',display_name:'Front',image:mask,width:500,height:500,is_default:1}],renders:[]},initialDesignData:{},productInfo:{title:'Isolated palette QA'},adapters:{library},locale:'en-US',onError:error=>{document.querySelector('#result').textContent=error.message;},onSave:()=>{},onClose:()=>{location.href='/admin/settings/editor-colors';}}));
}else`:'';
const source=`import React from 'react';import {createRoot} from 'react-dom/client';
import {EditorColorSettings} from './components/admin/EditorColorSettings.tsx';
import SettingsPage from './app/(admin)/admin/(protected)/settings/page.tsx';
import {editorLibraryAdapters} from './lib/editor-assets-client.ts';
${sdkImport}
${sdkRender}
createRoot(document.querySelector('#root')).render(React.createElement(location.pathname==='/admin/settings'?SettingsPage:EditorColorSettings));
document.querySelector('#read').onclick=async()=>{try { const colors=await editorLibraryAdapters(message=>{document.querySelector('#result').textContent=message;}).colors.list();document.querySelector('#result').textContent=JSON.stringify(colors); }catch(error){document.querySelector('#result').textContent=error.message;}};
`;
await bundler.build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},bundle:true,format:'esm',platform:'browser',jsx:'automatic',target:'es2022',outfile:join(temp,'app.js'),alias:{react:dirname(require.resolve('react/package.json')), 'react-dom':dirname(require.resolve('react-dom/package.json'))},define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},logLevel:'silent'}).catch(error=>{db.close();rmSync(temp,{recursive:true,force:true});throw error;});
const stylesheet=readFileSync('app/admin-globals.css','utf8').replace('@import "tailwindcss";','');
let origin;
const server=createServer(async(req,res)=>{
 try {
  const url=new URL(req.url,origin);let response;
  if(url.pathname==='/app.js')response=new Response(readFileSync(join(temp,'app.js')),{headers:{'content-type':'application/javascript'}});
  else if(url.pathname==='/app.css')response=new Response(readFileSync(join(temp,'app.css')),{headers:{'content-type':'text/css'}});
  else if(url.pathname==='/style.css')response=new Response(stylesheet,{headers:{'content-type':'text/css'}});
  else if(url.pathname.startsWith('/api/')) {
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=Buffer.concat(chunks),request=new NextRequest(url,{method:req.method,headers:req.headers,...(body.length?{body:body.toString()}: {})});
   if(url.pathname==='/api/admin/settings/editor-colors')response=req.method==='PUT'?await admin.PUT(request):admin.GET(request);
   else if(url.pathname==='/api/admin/me') { const user=auth.adminFromRequest(request);response=Response.json(user?{user:auth.publicAdmin(user)}:{error:'Sign in required.'},{status:user?200:401}); }
   else if(url.pathname==='/api/v1/editor/colors')response=req.method==='HEAD'?reader.HEAD():reader.GET(request);
   else response=new Response('Unknown route',{status:404});
  } else response=new Response(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated editor color settings QA</title>${sdkRoot?'<link rel="stylesheet" href="/app.css">':''}<link rel="stylesheet" href="/style.css"><body><main style="max-width:1320px;margin:auto;padding:32px"><p style="font-size:11px;color:#85909a">LOCAL QA · ISOLATED DATA</p><div id="root"></div><div style="margin-top:26px"><button id="read" class="btn">Read editor palette</button><output id="result" style="margin-left:16px;font-family:monospace;overflow-wrap:anywhere"></output></div></main><script type="module" src="/app.js"></script></body></html>`,{headers:{'content-type':'text/html; charset=utf-8','set-cookie':`printine_admin_session=${token}; Path=/; HttpOnly; SameSite=Lax`}});
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(error){console.error(error);res.writeHead(500);res.end('Local QA failed.');}
});
server.listen(0,'127.0.0.1',()=>{origin=`http://localhost:${server.address().port}`;writeFileSync('/tmp/printine-editor-colors-browser-url',origin);console.log(origin+'/admin/settings/editor-colors');});
const cleanup=()=>{server.close(()=>{db.close();rmSync(temp,{recursive:true,force:true});process.exit(0);});};
process.once('SIGTERM',cleanup);process.once('SIGINT',cleanup);
