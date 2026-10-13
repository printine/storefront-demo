// Synthetic outbox/recovery smoke in a real workerd SQLite Durable Object. No live writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require=createRequire(import.meta.url),wranglerRequire=createRequire(require.resolve("wrangler/package.json"));
const {build}=wranglerRequire("esbuild"),{Miniflare,convertV4MiniflareOptions}=wranglerRequire("miniflare");
const root=new URL("../",import.meta.url).pathname;
const schema=readFileSync(new URL("../db/schema.sql",import.meta.url),"utf8");
const handler=`import {getDb} from "./lib/server/db.ts";
import {enqueueCheckoutFulfillment,runCheckoutFulfillmentJobs} from "./lib/server/checkout-fulfillment-jobs.ts";
import {POST} from "./app/api/internal/fulfillment-jobs/route.ts";
export default {async fetch(request,env,ctx){
 const db=getDb(),path=new URL(request.url).pathname;
 if(path==='/api/internal/fulfillment-jobs')return POST();
 if(path==='/enqueue'){
  db.exec(${JSON.stringify(schema)});
  db.exec("INSERT OR IGNORE INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES('order','QA','hash','checkout','qa@example.test','{}','[]',0,0,0,'Standard',1)");
  db.exec("INSERT OR IGNORE INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES('group','order','qa','printine','qa','development','QA-P1',1)");
  db.prepare("INSERT OR IGNORE INTO printine_order_requests(id,order_id,fulfillment_order_id,app_id,environment,idempotency_key,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run("request","order","group","qa","development","stable-key",JSON.stringify({frozen:true}),1,1);
  enqueueCheckoutFulfillment('request');ctx.waitUntil(runCheckoutFulfillmentJobs('order'));return Response.json({saved:true},{status:201});
 }
 return Response.json(db.prepare('SELECT state,attempts FROM checkout_fulfillment_jobs').get());
}};`;
const bundle=await build({entryPoints:[root+'cloudflare/worker.mjs'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',external:['cloudflare:*','node:*'],logLevel:'silent',plugins:[{name:'isolated-handler',setup(build){
 build.onResolve({filter:/\.open-next\/worker\.js$/},args=>({path:args.path,namespace:'isolated-handler'}));
 build.onLoad({filter:/.*/,namespace:'isolated-handler'},()=>({contents:handler,resolveDir:root,loader:'js'}));
 build.onLoad({filter:/schema\.sql$/},()=>({contents:`export default ${JSON.stringify(schema)}`,loader:'js'}));
 build.onLoad({filter:/lib\/server\/db\.ts$/},()=>({contents:'import {databaseContext} from "./database-context.ts";export const getDb=()=>databaseContext.getStore().db;',loader:'js'}));
 build.onLoad({filter:/lib\/server\/printine\.ts$/},()=>({contents:'export class PrintineApiError extends Error {constructor(message,status){super(message);this.status=status;}}',loader:'js'}));
 build.onLoad({filter:/lib\/server\/printine-fulfillment\.ts$/},()=>({contents:`import {getDb} from './db.ts';import {PrintineApiError} from './printine.ts';export async function submitFulfillment(order,group){
 const row=getDb().prepare('SELECT idempotency_key,payload_json FROM printine_order_requests WHERE order_id=? AND fulfillment_order_id=?').get(order,group);
 const response=await fetch('https://verifier.test/order',{method:'POST',headers:{'idempotency-key':row.idempotency_key},body:row.payload_json});
 if(!response.ok)throw new PrintineApiError('Synthetic outage',response.status);
}`,loader:'js'}));
}}]});
let release,first=true;const gate=new Promise(resolve=>{release=resolve;}),calls=[];
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'isolated-checkout-jobs',modules:true,script:bundle.outputFiles[0].text,
 compatibilityDate:'2026-10-09',compatibilityFlags:['nodejs_compat'],durableObjects:{STOREFRONT_DATABASE:{className:'StorefrontDatabase',useSQLite:true}},
 outboundService:async request=>{calls.push({key:request.headers.get('idempotency-key'),body:await request.text()});
  if(first){first=false;await gate;return new Response('Synthetic outage',{status:503});}return Response.json({accepted:true});},
}]}));
async function until(predicate){for(let n=0;n<320;n++){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,25));}assert.fail('Persisted background retry did not complete');}
try {
 const started=performance.now();
 const response=await mf.dispatchFetch('https://store.test/enqueue');assert.equal(response.status,201);await response.json();
 await until(()=>calls.length===1);
 const running=await mf.dispatchFetch('https://store.test/status');assert.equal((await running.json()).state,'running');
 const elapsed=Math.round(performance.now()-started);release();
 // No explicit retry request: the native Durable Object alarm must perform the second attempt.
 await until(async()=>{const status=await mf.dispatchFetch('https://store.test/status');return (await status.json()).state==='done';});
 assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
 const denied=await mf.dispatchFetch('https://store.test/api/internal/fulfillment-jobs',{method:'POST',headers:{'x-internal-alarm':'true'}});assert.equal(denied.status,404);
 console.log(JSON.stringify({passed:true,runtime:'workerd SQLite Durable Object',checkout_returned_while_upstream_blocked:true,response_ms:elapsed,automatic_alarm_retry:true,stable_payload_and_key:true,upstream_calls:calls.length}));
} finally {release();await mf.dispose();}
