import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

function fixture(t) {
  const db=new DatabaseSync(':memory:'); db.exec(readFileSync('db/schema.sql','utf8')); t.after(()=>db.close());
  db.exec(`INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at)
    VALUES('order','PTEST','hash','idem','test@example.test','{}','[]',0,0,0,'Standard',1);
    INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at)
    VALUES('fulfillment','order','printine','printine','app','development','PTEST-P1',1);
    INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,created_at,updated_at)
    VALUES('request','order','fulfillment','app','development','frozen-key','{"frozen":true}',1,1)`);
  const state={calls:[],fail:null,gate:null};
  class PrintineApiError extends Error { constructor(message,status){super(message);this.status=status;} }
  const cache=new Map();
  function load(file) {
    if(cache.has(file))return cache.get(file).exports;
    const mod=new Module(file);cache.set(file,mod);const req=createRequire(file);
    mod.require=id=>{
      if(!id.startsWith('.')&&!id.startsWith('@/'))return req(id);
      const path=id.startsWith('@/')?resolve(`${id.slice(2)}.ts`):resolve(dirname(file),`${id}.ts`);
      if(path===resolve('lib/server/db.ts'))return {getDb:()=>db};
      if(path===resolve('lib/server/printine.ts'))return {PrintineApiError};
      if(path===resolve('lib/server/printine-fulfillment.ts'))return {submitFulfillment:async(order,group)=>{
        state.calls.push([order,group]);if(state.gate)await state.gate;if(state.fail)throw state.fail;
      }};
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
    return mod.exports;
  }
  const jobs=load(resolve('lib/server/checkout-fulfillment-jobs.ts'));
  const nextAlarm=load(resolve('cloudflare/fulfillment-alarm.ts')).nextFulfillmentAlarm;
  return {db,state,jobs,nextAlarm,load,PrintineApiError,row:()=>db.prepare('SELECT * FROM checkout_fulfillment_jobs').get()};
}

test('two background dispatchers cannot claim the same active job or change its original request',async t=>{
  const f=fixture(t);f.jobs.enqueueCheckoutFulfillment('request');f.jobs.enqueueCheckoutFulfillment('request');
  let release;f.state.gate=new Promise(resolve=>{release=resolve;});
  const first=f.jobs.runCheckoutFulfillmentJobs('order');
  await f.jobs.runCheckoutFulfillmentJobs('order');assert.equal(f.state.calls.length,1);assert.equal(f.row().state,'running');
  assert.ok(f.row().lease_until>Date.now());release();await first;
  assert.equal(f.row().state,'done');assert.equal(f.row().lease_token,null);
  assert.equal(f.db.prepare('SELECT idempotency_key FROM printine_order_requests').get().idempotency_key,'frozen-key');
  assert.equal(f.db.prepare('SELECT payload_json FROM printine_order_requests').get().payload_json,'{"frozen":true}');
});

test('expired leases recover after interruption; future leases are not duplicated',async t=>{
  const f=fixture(t);f.jobs.enqueueCheckoutFulfillment('request');
  f.db.prepare("UPDATE checkout_fulfillment_jobs SET state='running',lease_until=?,lease_token='interrupted',attempts=1").run(Date.now()-1);
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.state.calls.length,1);assert.equal(f.row().attempts,2);assert.equal(f.row().state,'done');
});

test('temporary failures back off, while permissions failures pause until a validated retry',async t=>{
  const f=fixture(t);f.jobs.enqueueCheckoutFulfillment('request');f.state.fail=new f.PrintineApiError('outage',503);
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.row().state,'pending');assert.ok(f.row().next_attempt_at>Date.now());
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.state.calls.length,1);
  f.db.exec('UPDATE checkout_fulfillment_jobs SET next_attempt_at=0');f.state.fail=new f.PrintineApiError('wrong App',403);
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.row().state,'failed');
  f.jobs.resumeCheckoutFulfillment('other-order');assert.equal(f.row().state,'failed');
  f.jobs.resumeCheckoutFulfillment('order');f.state.fail=null;await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.row().state,'done');
});

test('automatic retries stop after the configured budget and cannot scan unrelated historical failures',async t=>{
  const f=fixture(t);f.state.fail=new Error('network outage');
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.state.calls.length,0);
  f.jobs.enqueueCheckoutFulfillment('request');
  for(let i=0;i<8;i++){f.db.exec('UPDATE checkout_fulfillment_jobs SET next_attempt_at=0');await f.jobs.runCheckoutFulfillmentJobs();}
  assert.equal(f.row().state,'failed');assert.equal(f.row().attempts,8);
  await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.state.calls.length,8);
});

test('alarm deadlines include queued jobs and expired leases, and ignore paused or completed jobs',t=>{
  const f=fixture(t),now=1000000;assert.equal(f.nextAlarm(f.db,now),now+86400000);
  f.jobs.enqueueCheckoutFulfillment('request');f.db.exec('UPDATE checkout_fulfillment_jobs SET next_attempt_at=0');
  assert.equal(f.nextAlarm(f.db,now),now+1000);
  f.db.prepare("UPDATE checkout_fulfillment_jobs SET state='running',lease_until=?").run(now+120000);
  assert.equal(f.nextAlarm(f.db,now),now+120000);
  f.db.exec("UPDATE checkout_fulfillment_jobs SET state='failed'");assert.equal(f.nextAlarm(f.db,now),now+86400000);
});

test('HTTP callers cannot impersonate an internal alarm with a header; the server context authorizes it',async t=>{
  const f=fixture(t),route=f.load(resolve('app/api/internal/fulfillment-jobs/route.ts'));
  assert.equal((await route.POST(new Request('https://shop.test/api/internal/fulfillment-jobs',{method:'POST',headers:{'x-internal-alarm':'true'}}))).status,404);
  const context=f.load(resolve('lib/server/database-context.ts')).databaseContext;
  const response=await context.run({db:f.db,schema:'',internalFulfillmentAlarm:true},()=>route.POST());assert.equal(response.status,204);
});


test("validated replay expedites its own backed-off job while an old lease cannot finish a replacement claim",async t=>{
  const f=fixture(t);f.jobs.enqueueCheckoutFulfillment("request");
  f.db.prepare("UPDATE checkout_fulfillment_jobs SET next_attempt_at=?").run(Date.now()+300000);
  f.jobs.resumeCheckoutFulfillment("order");assert.ok(f.row().next_attempt_at<=Date.now());
  let releaseOld;f.state.gate=new Promise(resolve=>{releaseOld=resolve;});
  const old=f.jobs.runCheckoutFulfillmentJobs("order");
  f.db.prepare("UPDATE checkout_fulfillment_jobs SET lease_until=0").run();
  let releaseNew;f.state.gate=new Promise(resolve=>{releaseNew=resolve;});
  const replacement=f.jobs.runCheckoutFulfillmentJobs("order"),token=f.row().lease_token;
  releaseOld();await old;assert.equal(f.row().state,"running");assert.equal(f.row().lease_token,token);
  releaseNew();await replacement;assert.equal(f.row().state,"done");
});


test("concurrent checkouts share a maximum of two active fulfillment jobs",async t=>{
  const f=fixture(t);
  for(const suffix of ["2","3"]) {
    f.db.prepare("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES(?,?,?,?,?,'{}','[]',0,0,0,'Standard',1)").run("order"+suffix,"PTEST"+suffix,"hash"+suffix,"idem"+suffix,"test@example.test");
    f.db.prepare("INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES(?,?,'printine','printine','app','development',?,1)").run("fulfillment"+suffix,"order"+suffix,"external"+suffix);
    f.db.prepare("INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,created_at,updated_at) VALUES(?,?,?,'app','development',?,'{}',1,1)").run("request"+suffix,"order"+suffix,"fulfillment"+suffix,"key"+suffix);
  }
  for(const id of ["request","request2","request3"])f.jobs.enqueueCheckoutFulfillment(id);
  let release;f.state.gate=new Promise(resolve=>{release=resolve;});
  const one=f.jobs.runCheckoutFulfillmentJobs("order"),two=f.jobs.runCheckoutFulfillmentJobs("order2");
  await f.jobs.runCheckoutFulfillmentJobs("order3");assert.equal(f.state.calls.length,2);
  assert.equal(f.db.prepare("SELECT state FROM checkout_fulfillment_jobs WHERE request_id='request3'").get().state,"pending");
  release();await Promise.all([one,two]);await f.jobs.runCheckoutFulfillmentJobs();assert.equal(f.state.calls.length,3);
});

test('a healthy long archive renews its lease while interrupted workers remain recoverable',async t=>{
  t.mock.timers.enable({apis:['setInterval','Date'],now:1_000_000});
  const f=fixture(t);f.jobs.enqueueCheckoutFulfillment('request');
  let release;f.state.gate=new Promise(resolve=>{release=resolve;});
  const running=f.jobs.runCheckoutFulfillmentJobs('order'),first=f.row().lease_until;
  t.mock.timers.tick(30_000);assert.equal(f.row().lease_until,first+30_000);
  assert.equal(f.row().state,'running');release();await running;assert.equal(f.row().state,'done');
  t.mock.timers.tick(120_000);assert.equal(f.row().lease_until,null);
});
