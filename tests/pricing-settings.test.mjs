import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';
const rules={markupPercent:50,minimumMarkupCny:10,exchangeRateCnyPerUsd:7,rounding:'up_cent'};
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
 const route=load(resolve('app/api/admin/settings/pricing/route.ts')),service=load(resolve('lib/server/pricing.ts'));
 const request=(role,body,headers={})=>new NextRequest('https://shop.test/api/admin/settings/pricing',{
  method:body===undefined?'GET':'PUT',headers:{...(role?{cookie:'printine_admin_session='+role}:{}),'content-type':'application/json','x-printine-request':'1',origin:'https://shop.test',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {db,route,service,request};
}

test('pricing starts unconfigured, persists every rule and version, and survives service reads',async t=>{
 const f=fixture(t);assert.deepEqual(f.service.readPricingSettings(),{rules:null,version:0,updatedAt:null});
 const response=await f.route.PUT(f.request('owner',{rules,version:0}));assert.equal(response.status,200);
 const first=await response.json();assert.deepEqual(first.rules,rules);assert.equal(first.version,1);assert.ok(first.updatedAt>0);
 assert.deepEqual(f.service.readPricingSettings(),first);assert.equal(response.headers.get('cache-control'),'no-store');
 const changed={...rules,markupPercent:40,minimumMarkupCny:30,exchangeRateCnyPerUsd:6.91,rounding:'up_99'};
 assert.equal((await f.route.PUT(f.request('admin',{rules:changed,version:1}))).status,200);
 assert.deepEqual(f.service.readPricingSettings().rules,changed);assert.equal(f.service.readPricingSettings().version,2);
 assert.deepEqual(JSON.parse(f.db.prepare('SELECT config_json FROM store_pricing_settings WHERE id=1').get().config_json),changed);
});

test('owner/admin, same-origin mutation and valid configuration are required; stale versions never overwrite',async t=>{
 const f=fixture(t),input={rules,version:0};
 assert.equal((await f.route.GET(f.request(null))).status,401);assert.equal((await f.route.GET(f.request('staff'))).status,403);
 assert.equal((await f.route.PUT(f.request(null,input))).status,401);assert.equal((await f.route.PUT(f.request('staff',input))).status,403);
 assert.equal((await f.route.PUT(f.request('owner',input,{'x-printine-request':''}))).status,403);
 assert.equal((await f.route.PUT(f.request('owner',input,{origin:'https://evil.test'}))).status,403);
 for(const patch of [{rules:{...rules,exchangeRateCnyPerUsd:0}},{rules:{...rules,minimumMarkupCny:-1}},{version:NaN},{rules:{...rules,rounding:'bad'}}]) assert.equal((await f.route.PUT(f.request('owner',{...input,...patch}))).status,400);
 assert.deepEqual(f.service.readPricingSettings(),{rules:null,version:0,updatedAt:null});
 assert.equal((await f.route.PUT(f.request('owner',input))).status,200);
 assert.equal((await f.route.PUT(f.request('admin',{...input,rules:{...rules,markupPercent:90}}))).status,409);
 assert.deepEqual(f.service.readPricingSettings().rules,rules);
 f.db.exec("UPDATE admin_users SET status='disabled' WHERE id='owner'");assert.equal((await f.route.PUT(f.request('owner',{rules,version:1}))).status,401);
});

test('pricing persistence uses the Durable Object atomic path and rolls back failed writes',t=>{
 const f=fixture(t);let calls=0;
 f.db.transactionSync=callback=>{calls++;f.db.exec('BEGIN IMMEDIATE');try{const result=callback();f.db.exec('COMMIT');return result;}catch(error){f.db.exec('ROLLBACK');throw error;}};
 assert.equal(f.service.savePricingSettings({rules,version:0}).version,1);assert.equal(calls,1);
 f.db.exec("CREATE TRIGGER reject_pricing BEFORE UPDATE ON store_pricing_settings BEGIN SELECT RAISE(ABORT, 'write rejected'); END");
 assert.throws(()=>f.service.savePricingSettings({rules:{...rules,markupPercent:99},version:1}),/write rejected/);
 assert.equal(calls,2);assert.equal(f.service.readPricingSettings().version,1);assert.deepEqual(f.service.readPricingSettings().rules,rules);
});

test('corrupt stored rules fail safely without returning stored data or accepting writes',async t=>{
 const f=fixture(t);f.service.savePricingSettings({rules,version:0});
 f.db.exec("UPDATE store_pricing_settings SET config_json='{broken-private-value'");
 let response=await f.route.GET(f.request('owner'));assert.equal(response.status,503);assert.doesNotMatch(JSON.stringify(await response.json()),/broken-private-value/);
 response=await f.route.PUT(f.request('owner',{rules,version:1}));assert.equal(response.status,503);assert.doesNotMatch(JSON.stringify(await response.json()),/broken-private-value/);
});

test('old JSON settings are normalized without rewriting storage; the next save writes four rules only',async t=>{
 const f=fixture(t),legacy={markupPercent:50,minimumProfitCny:10,exchangeRateCnyPerUsd:7,rounding:'up_cent',domesticShippingReserveCny:200,warehouseHandlingReserveCny:300,afterSalesReserveCny:400};
 f.db.prepare('INSERT INTO store_pricing_settings VALUES(1,?,3,123)').run(JSON.stringify(legacy));
 const read=await f.route.GET(f.request('owner'));assert.equal(read.status,200);assert.deepEqual((await read.json()).rules,rules);
 assert.deepEqual(JSON.parse(f.db.prepare('SELECT config_json FROM store_pricing_settings').get().config_json),legacy,'reading does not mutate saved settings');
 const saved=await f.route.PUT(f.request('owner',{rules,version:3}));assert.equal(saved.status,200);
 assert.deepEqual(JSON.parse(f.db.prepare('SELECT config_json FROM store_pricing_settings').get().config_json),rules);
});
