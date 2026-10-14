import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';
function fixture(t) {
 const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));t.after(()=>db.close());
 for(const role of ['owner','admin','staff']) {
  db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(role,role,role+'@test.invalid','unused',role,'active',1,1);
  db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(createHash('sha256').update(role).digest('hex'),role,1,Math.floor(Date.now()/1000)+3600);
 }
 const modules=new Map();
 function load(file) {
  if(modules.has(file))return modules.get(file).exports;
  const mod=new Module(file);modules.set(file,mod);const require=createRequire(file);
  mod.require=id=>{
   if(!id.startsWith('@/')&&!id.startsWith('.'))return require(id);
   const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id+'.ts');
   if(path===resolve('lib/server/db.ts'))return {getDb:()=>db};
   return load(path);
  };
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
  return mod.exports;
 }
 const admin=load(resolve('app/api/admin/settings/editor-colors/route.ts')),reader=load(resolve('app/api/v1/editor/colors/route.ts'));
 const config=load(resolve('lib/editor-colors.ts')),service=load(resolve('lib/server/editor-colors.ts'));
 const request=(role,body,headers={})=>new NextRequest('https://shop.test/api/admin/settings/editor-colors',{
  method:body===undefined?'GET':'PUT',headers:{...(role?{cookie:'printine_admin_session='+role}:{}),'content-type':'application/json','x-printine-request':'1',origin:'https://shop.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const publicRequest=(query='')=>new NextRequest('https://shop.test/api/v1/editor/colors'+query);
 return {db,admin,reader,config,service,request,publicRequest};
}
const palette={version:0,colors:[{name:' Forest ',hex:'#abc'},{name:'White',hex:'#ffffff'}]};

test('store palette starts empty, persists normalized names/colors and order, and allows clearing it',async t=>{
 const f=fixture(t);assert.deepEqual(f.service.readEditorColors(),{version:0,colors:[]});
 let result=await (await f.admin.PUT(f.request('owner',palette))).json();
 assert.deepEqual(result,{version:1,colors:[{name:'Forest',hex:'#AABBCC'},{name:'White',hex:'#FFFFFF'}]});
 assert.deepEqual(f.service.readEditorColors(),result);
 assert.deepEqual(await f.admin.GET(f.request('staff')).json(),result);
 result=await (await f.admin.PUT(f.request('admin',{...result,colors:[...result.colors].reverse()}))).json();
 assert.equal(result.version,2);assert.equal(result.colors[0].hex,'#FFFFFF');
 assert.deepEqual(await f.reader.GET(f.publicRequest()).json(),{success:true,data:['#FFFFFF','#AABBCC']});
 assert.equal((await f.admin.PUT(f.request('admin',{version:2,colors:[]}))).status,200);
 assert.deepEqual(await f.reader.GET(f.publicRequest()).json(),{success:true,data:[]});
});

test('admin writes require active owner/admin session and valid same-origin mutation; staff can only read',async t=>{
 const f=fixture(t);
 assert.equal(f.admin.GET(f.request(null)).status,401);
 assert.equal((await f.admin.PUT(f.request(null,palette))).status,401);
 assert.equal((await f.admin.PUT(f.request('staff',palette))).status,403);
 assert.equal((await f.admin.PUT(f.request('owner',palette,{'x-printine-request':''}))).status,403);
 assert.equal((await f.admin.PUT(f.request('owner',palette,{origin:'https://evil.test'}))).status,403);
 f.db.exec("UPDATE admin_users SET status='disabled' WHERE id='owner'");
 assert.equal((await f.admin.PUT(f.request('owner',palette))).status,401);
 assert.deepEqual(f.service.readEditorColors(),{version:0,colors:[]});
});

test('duplicate, invalid, excessive and untrusted fields never overwrite the stored palette',async t=>{
 const f=fixture(t);
 for(const value of [
  {...palette,version:-1},{...palette,version:0.5},{...palette,version:Number.MAX_SAFE_INTEGER},
  {version:0,colors:[{name:'',hex:'#abc'},{name:'',hex:'#AABBCC'}]},
  {version:0,colors:[{name:'x'.repeat(41),hex:'#123456'}]},
  {version:0,colors:[{name:'bad\nname',hex:'#123456'}]},
  {version:0,colors:[{name:'',hex:'red'}]}, {version:0,colors:[{name:'',hex:'#abcd'}]},
  {version:0,colors:[{name:'',hex:'url(https://evil.test)'}]},
  {version:0,colors:Array.from({length:65},(_,i)=>({name:'',hex:'#'+i.toString(16).padStart(6,'0')}))},
  {version:0,colors:[null]}, {version:0,colors:[{name:4,hex:'#FFFFFF'}]},
 ]) { assert.equal((await f.admin.PUT(f.request('owner',value))).status,400); }
 assert.deepEqual(f.service.readEditorColors(),{version:0,colors:[]});
 const valid={version:0,colors:Array.from({length:64},(_,i)=>({name:'',hex:'#'+i.toString(16).padStart(6,'0')}))};
 assert.equal((await f.admin.PUT(f.request('owner',valid))).status,200);
 assert.equal(f.service.readEditorColors().colors.length,64);
});

test('stale version gets a conflict without overwriting another admin; Durable Object transaction path is atomic',async t=>{
 const f=fixture(t);let calls=0;
 f.db.transactionSync=callback=>{calls++;f.db.exec('BEGIN IMMEDIATE');try { const result=callback();f.db.exec('COMMIT');return result; } catch(error){f.db.exec('ROLLBACK');throw error;}};
 assert.equal((await f.admin.PUT(f.request('owner',palette))).status,200);
 assert.equal((await f.admin.PUT(f.request('admin',{version:0,colors:[]}))).status,409);
 assert.equal(f.service.readEditorColors().version,1);assert.equal(f.service.readEditorColors().colors.length,2);assert.equal(calls,2);
});

test('public reader works without Gateway connection or assets scope, hides internal config, and reports corruption',async t=>{
 const f=fixture(t);f.service.saveEditorColors(palette);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM printine_connection').get().n,0);
 const result=f.reader.GET(f.publicRequest());assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store');
 assert.deepEqual(await result.json(),{success:true,data:['#AABBCC','#FFFFFF']});
 assert.equal(f.reader.GET(f.publicRequest('?app_id=anything')).status,400);assert.equal(f.reader.HEAD().status,405);
 f.db.prepare("UPDATE catalog_meta SET value=? WHERE key='editor_colors_v1'").run('{broken-secret');
 const failure=f.reader.GET(f.publicRequest());assert.equal(failure.status,503);assert.doesNotMatch(JSON.stringify(await failure.json()),/broken-secret/);
});
