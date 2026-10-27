import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import ts from "typescript";

function fixture() {
  const state = { alarm: null, schemaReady: true, deadline: null, gc: 0, status: 204, contexts: [], alarms: [] };
  const values = new Map(), context = new AsyncLocalStorage();
  const db = {prepare: query => ({get: () => query.includes("sqlite_master") ? state.schemaReady ? {present:1} : undefined : {next_at:state.deadline}})};
  const ctx = {storage: {
    getAlarm: async () => state.alarm,
    setAlarm: async deadline => {state.alarm=deadline; state.alarms.push(deadline);},
    get: async key => values.get(key), put: async (key,value) => values.set(key,value),
  }, waitUntil() {}};
  const path = resolve("cloudflare/worker.mjs"), mod = new Module(path), req = createRequire(path);
  mod.require = id => {
    if(id.includes("credential-bindings"))return {withCredentialBindings:(_env,work)=>work()};
    if(id === "cloudflare:workers") return {DurableObject:class {constructor(ctx,env){this.ctx=ctx;this.env=env;}}};
    if(id.endsWith("worker.js")) return {default:{fetch:async request => {
      state.contexts.push({url:request.url,context:context.getStore()});
      return new Response(null,{status:state.status});
    }}};
    if(id.endsWith("schema.sql")) return {default:"schema"};
    if(id.includes("durable-database")) return {DurableDatabase:class {asNodeDatabase(){return db;} collectGarbage(){state.gc++;}}};
    if(id.includes("database-context")) return {databaseContext:context};
    if(id.includes("fulfillment-alarm")) {
      const file=resolve("cloudflare/fulfillment-alarm.ts"), helper=new Module(file);
      helper._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
      return helper.exports;
    }
    return req(id);
  };
  mod._compile(ts.transpileModule(readFileSync(path,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path);
  return {state,ctx,values,worker:new mod.exports.StorefrontDatabase(ctx,{})};
}

test("ordinary requests schedule due jobs but cannot set the internal alarm authorization",async()=>{
  const f=fixture(),start=Date.now();f.state.deadline=start;
  await f.worker.fetch(new Request("https://shop.test/api/internal/fulfillment-jobs",{headers:{"x-internal-alarm":"true"}}));
  assert.equal(f.state.contexts[0].context.internalFulfillmentAlarm,undefined);
  assert.ok(f.state.alarm>=start+1000 && f.state.alarm<start+2000);
  f.state.deadline=start+120000;await f.worker.scheduleFulfillmentAlarm();
  assert.ok(f.state.alarm<start+2000,"a new request must not postpone an earlier wake-up");
});

test("alarm dispatch sets a recovery wake-up, carries trusted context and preserves daily GC",async()=>{
  const f=fixture(),start=Date.now();f.state.deadline=start+120000;
  await f.worker.alarm();
  assert.ok(f.state.alarms[0]>=start+60000 && f.state.alarms[0]<start+61000);
  assert.equal(f.state.contexts[0].context.internalFulfillmentAlarm,true);
  assert.match(f.state.contexts[0].url,/api\/internal\/fulfillment-jobs$/);
  assert.equal(f.state.alarm,f.state.deadline);assert.equal(f.state.gc,1);
  await f.worker.alarm();assert.equal(f.state.gc,1);
  f.values.set("printine-last-gc",Date.now()-86400001);
  await f.worker.alarm();assert.equal(f.state.gc,2);
});

test("failed alarm retains its persisted recovery wake-up; static assets need no initialized schema",async()=>{
  const f=fixture(),start=Date.now();f.state.status=500;
  await assert.rejects(f.worker.alarm(),/persisted checkout/);
  assert.ok(f.state.alarm>=start+60000 && f.state.alarm<start+61000);
  assert.equal(f.state.gc,0);
  f.state.schemaReady=false;f.state.alarm=null;
  await f.worker.fetch(new Request("https://shop.test/image.png"));
  assert.ok(f.state.alarm>=start+86400000);
});


test("email and reconciliation deadlines share the persisted alarm without scheduling payments",()=>{
 const file=resolve('cloudflare/fulfillment-alarm.ts'),helper=new Module(file);helper._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
 const db=new DatabaseSync(':memory:');try{db.exec(readFileSync('db/schema.sql','utf8'));const now=1800000000000;
 db.prepare(`INSERT INTO email_deliveries(id,event_key,template,recipient,subject,message_json,provider,config_version,next_attempt_at,created_at) VALUES('mail','unique','test','test@example.test','English test','{}','smtp',1,?,?)`).run(now+30000,now);
 assert.equal(helper.exports.nextFulfillmentAlarm(db,now),now+30000);
 db.prepare("UPDATE email_deliveries SET state='sent'").run();db.prepare("INSERT INTO store_email_settings(id,enabled,config_json,version,updated_at,updated_by) VALUES(1,1,'{}',1,?,'owner')").run(now);
 assert.equal(helper.exports.nextFulfillmentAlarm(db,now),now+300000);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM printine_payment_intents').get().n,0);
 }finally{db.close();}
});
