import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { unifiedQuote, includedQuote } from "./helpers/fulfillment-quote.mjs";
const orderId="ord_11111111-1111-4111-8111-111111111111", groupId="fo_22222222-2222-4222-8222-222222222222";
const owner={id:"owner",name:"Store owner",role:"owner",status:"active"};
function fixture(t) {
  const db=new DatabaseSync(":memory:");db.exec(readFileSync("db/schema.sql","utf8"));t.after(()=>db.close());
  db.prepare("INSERT INTO demo_orders(id,order_no,access_token_hash,idempotency_key,email,address_json,items_json,subtotal_cents,shipping_cents,total_cents,shipping_method,created_at) VALUES(?,'PTEST','hash','key','example@example.test','{}','[]',2000,0,2000,'Standard',1)").run(orderId);
  db.prepare("INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,app_id,environment,external_order_id,created_at) VALUES(?,?,'pod','printine','app','development','PTEST-P1',1)").run(groupId,orderId);
  db.prepare("INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,external_order_id,app_id,environment,idempotency_key,payload_json,printine_order_id,created_at,updated_at) VALUES('request',?,?,'PTEST-P1','app','development','create-key','{}','remote',1,1)").run(orderId,groupId);
  const funding={simulation:true,mode:"manual",status:"awaiting_payment",review_required:false,currency:"USD",required_minor:1300,reserved_minor:0,captured_minor:0,refunded_minor:0,version:3};
  const quote={quote_id:"quote",quote_version:3,currency:"USD",amount_minor:1300,items:[{item_id:"item",quantity:2,unit_amount_minor:500}],shipping_minor:200,other_minor:100};
  const state={quote:{order_id:"remote",order_version:4,funding,quote,can_pay:true,reason:null},connection:{appId:"app",environment:"development",scopes:["orders:read","orders:write"]},calls:[],saved:[],fail:null,quoteCalls:0,pay:null,actor:owner,handler:null};
  class PrintineApiError extends Error {constructor(message,status){super(message);this.status=status;}}
  const cache=new Map();
  function load(file) {
    if(cache.has(file))return cache.get(file).exports;
    const mod=new Module(file);cache.set(file,mod);const req=createRequire(file);
    mod.require=id=>{
      if(!id.startsWith(".")&&!id.startsWith("@/"))return req(id);
      const path=id.startsWith("@/")?resolve(`${id.slice(2)}.ts`):resolve(dirname(file),`${id}.ts`);
      if(path===resolve("lib/server/auth.ts"))return {adminFromRequest:()=>state.actor};
      if(path===resolve("lib/server/db.ts"))return {getDb:()=>db};
      if(path===resolve("lib/server/printine-fulfillment.ts"))return {reconcileFulfillmentPayment:(order,group,data)=>state.saved.push({order,group,data})};
      if(path===resolve("lib/server/printine.ts"))return {PrintineApiError,connectionStatus:()=>state.connection,verifySavedConnection:async()=>{state.verifications=(state.verifications??0)+1;return state.connection;},printineRequest:async(path,init)=>{
        if(path.endsWith("payment-quote")){state.quoteCalls++;return Response.json({data:state.quote});}
        const payload=JSON.parse(init.body);state.calls.push({path,init,payload});
        if(state.handler)return state.handler(payload);
        if(state.fail)throw state.fail;
        if(state.pay)return Response.json({data:state.pay});
        return Response.json({data:{id:"remote",funding:{...funding,status:"captured",captured_minor:payload.amount_minor},payment_receipt:{id:"receipt",order_id:"remote",request_key:payload.request_key,quote_id:payload.quote_id,quote_version:payload.quote_version??payload.expected_version,currency:payload.currency,amount_minor:payload.amount_minor,simulation:true}}});
      }};
      return load(path);
    };
    mod._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);return mod.exports;
  }
  return {db,state,load,payments:load(resolve("lib/server/printine-payments.ts")),PrintineApiError};
}
test("review uses actual quote totals and stores only an immutable server-side payment body",async t=>{
  const {db,state,payments}=fixture(t),[item]=await payments.reviewPrintinePayments(owner,[orderId]);
  assert.ok(item.intentId);assert.deepEqual(item.quote,state.quote.quote);assert.equal(state.calls.length,0);
  const intent=db.prepare("SELECT * FROM printine_payment_intents").get(),body=JSON.parse(intent.payload_json);
  assert.equal(body.amount_minor,1300);assert.equal(body.expected_order_version,4);assert.equal(body.expected_version,3);assert.equal(intent.actor_id,"owner");
  assert.ok(!/design|recipient|address|email/.test(intent.payload_json));
  assert.equal((await payments.reviewPrintinePayments(owner,[orderId]))[0].intentId,item.intentId);
});
test("staff cannot review or pay; invalid IDs do not call the upstream",async t=>{
  const {state,payments}=fixture(t);
  await assert.rejects(()=>payments.reviewPrintinePayments({...owner,role:"staff"},[orderId]),e=>e.status===403);
  await assert.rejects(()=>payments.payPrintineIntent({...owner,role:"staff"},"pay_any"),e=>e.status===403);
  await assert.rejects(()=>payments.reviewPrintinePayments(owner,["invalid"]),e=>e.status===400);
  assert.equal(state.quoteCalls,0);assert.equal(state.calls.length,0);
});
test("wrong App, awaiting quote, automatic funding and invalid quote arithmetic cannot produce a payable intent",async t=>{
  const {db,state,payments}=fixture(t);
  state.connection.appId="wrong";assert.match((await payments.reviewPrintinePayments(owner,[orderId]))[0].error,/Reconnect/);
  state.connection.appId="app";state.quote.can_pay=false;state.quote.reason="Awaiting approved quote";assert.match((await payments.reviewPrintinePayments(owner,[orderId]))[0].error,/not ready/);
  state.quote.can_pay=true;state.quote.funding.mode="automatic";assert.ok((await payments.reviewPrintinePayments(owner,[orderId]))[0].error);
  state.quote.funding.mode="manual";state.quote.quote.amount_minor=999;assert.ok((await payments.reviewPrintinePayments(owner,[orderId]))[0].error);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n,0);
});
test("successful payment reconciles the receipt and never sends a second payment after local success",async t=>{
  const {db,state,payments}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  assert.deepEqual(await payments.payPrintineIntent(owner,intentId),{intentId,state:"succeeded"});
  assert.equal(state.saved[0].order,orderId);assert.equal(state.saved[0].group,groupId);
  assert.equal(state.calls[0].init.headers["idempotency-key"],state.calls[0].payload.request_key);
  assert.equal(db.prepare("SELECT state FROM printine_payment_intents").get().state,"succeeded");
  await payments.payPrintineIntent(owner,intentId);assert.equal(state.calls.length,1);assert.equal(state.verifications,1,"one fresh review identity check, no duplicate introspection per payment");
});
test("uncertain network outcomes retry the exact original body/key and preserve a successful concurrent result",async t=>{
  const {db,state,payments}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  state.fail=new Error("network interrupted");const failed=await payments.payPrintineIntent(owner,intentId);assert.equal(failed.state,"unknown");assert.match(failed.error,/same request/);
  const original=state.calls[0].init.body;state.fail=null;assert.equal((await payments.payPrintineIntent(owner,intentId)).state,"succeeded");
  assert.equal(state.calls[1].init.body,original);assert.equal(db.prepare("SELECT state FROM printine_payment_intents").get().state,"succeeded");
});
test("insufficient funds are a per-order failure and malformed success cannot be labelled paid",async t=>{
  const {db,state,payments,PrintineApiError}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  state.fail=new PrintineApiError("Insufficient available funds",402);assert.equal((await payments.payPrintineIntent(owner,intentId)).state,"failed");assert.equal(state.saved.length,0);
  state.fail=null;state.pay={id:"remote",funding:{...state.quote.funding,status:"reserved"},payment_receipt:{}};
  assert.equal((await payments.payPrintineIntent(owner,intentId)).state,"unknown");assert.equal(state.saved.length,0);assert.equal(db.prepare("SELECT state FROM printine_payment_intents").get().state,"unknown");
});


test("unknown payments survive a closed dialog and resume the original request even after upstream capture",async t=>{
  const {db,state,payments}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  state.fail=new Error("lost response");await payments.payPrintineIntent(owner,intentId);
  const original=state.calls[0].init.body;state.quote.can_pay=false;state.quote.funding.status="captured";
  const queries=state.quoteCalls,[resumed]=await payments.reviewPrintinePayments(owner,[orderId]);
  assert.equal(resumed.intentId,intentId);assert.equal(resumed.resume,true);assert.equal(state.quoteCalls,queries);
  state.fail=null;assert.equal((await payments.payPrintineIntent(owner,resumed.intentId)).state,"succeeded");
  assert.equal(state.calls[1].init.body,original);assert.equal(db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n,1);
});

test("a late failing concurrent response cannot overwrite an already persisted successful result",async t=>{
  const {db,state,payments}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  let succeed,fail;let calls=0;
  state.handler=payload=>++calls===1?new Promise(resolve=>{succeed=()=>resolve(Response.json({data:{id:"remote",funding:{...state.quote.funding,status:"captured",captured_minor:1300},payment_receipt:{id:"receipt",order_id:"remote",request_key:payload.request_key,quote_id:"quote",quote_version:3,currency:"USD",amount_minor:1300,simulation:true}}}));}):new Promise((_resolve,reject)=>{fail=()=>reject(new Error("late network timeout"));});
  const one=payments.payPrintineIntent(owner,intentId),two=payments.payPrintineIntent(owner,intentId);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);
  succeed();assert.equal((await one).state,"succeeded");fail();assert.equal((await two).state,"succeeded");
  assert.equal(db.prepare("SELECT state FROM printine_payment_intents").get().state,"succeeded");
});

test("a post-payment authorization failure is uncertain and preserves the original request for reconciliation",async t=>{
  const {state,payments,PrintineApiError}=fixture(t),[{intentId}]=await payments.reviewPrintinePayments(owner,[orderId]);
  state.fail=new PrintineApiError("Binding revoked after capture",403);assert.equal((await payments.payPrintineIntent(owner,intentId)).state,"unknown");
  assert.equal((await payments.reviewPrintinePayments(owner,[orderId]))[0].intentId,intentId);
});

test("payment HTTP requests enforce mutation, session, role, bounded bodies and the narrow payment DTO",async t=>{
  const {state,load}=fixture(t),route=load(resolve("app/api/admin/orders/printine-payments/route.ts"));
  const request=(body,extra={})=>Object.assign(new Request("https://shop.test/api/admin/orders/printine-payments",{method:"POST",headers:{"content-type":"application/json","x-printine-request":"1",origin:"https://shop.test",...extra},body:JSON.stringify(body)}),{nextUrl:new URL("https://shop.test/api/admin/orders/printine-payments")});
  assert.equal((await route.POST(request({action:"review",orderIds:[orderId]},{origin:"https://other.test"}))).status,403);
  state.actor=null;assert.equal((await route.POST(request({action:"review",orderIds:[orderId]}))).status,401);
  state.actor={...owner,role:"staff"};assert.equal((await route.POST(request({action:"review",orderIds:[orderId]}))).status,403);
  state.actor=owner;assert.equal((await route.POST(request({action:"pay",intentId:"pay_bad",design_data:{}}))).status,400);
  assert.equal((await route.POST(request({action:"review",orderIds:["x".repeat(17000)]}))).status,413);
  assert.equal(state.quoteCalls,0);assert.equal(state.calls.length,0);
  assert.equal((await route.POST(request({action:"review",orderIds:[orderId]}))).status,200);
});

function setUnified(state, quote = unifiedQuote()) {
  state.quote = { order_id: "remote", current_order_version: quote.order_version, quote, can_pay: true, reason: null };
  return quote;
}
test("v2 MC USD review freezes every identity, source hash, version and explicit acceptance without paying", async t => {
  const { db, state, payments } = fixture(t), quote = setUnified(state);
  const [item] = await payments.reviewPrintinePayments(owner, [orderId]);
  assert.deepEqual(item.quote, quote); assert.ok(item.intentId); assert.equal(state.calls.length, 0);
  const intent = db.prepare("SELECT * FROM printine_payment_intents").get(), body = JSON.parse(intent.payload_json);
  assert.deepEqual(body, { contract: quote.contract, pricing_contract_version: 2, request_key: intent.request_key, quote_id: quote.quote_id, quote_version: 3,
    order_version: 4, fc_quote_id: quote.fc_quote_id, quote_snapshot_hash: quote.fc_quote_snapshot_hash, amount_minor: 1970, currency: "USD", accepted_quote: true });
  assert.equal(intent.amount_minor, 1970); assert.equal(intent.order_version, 4);
  await assert.rejects(() => payments.payPrintineIntent(owner, item.intentId), e => e.status === 400);
  assert.equal(state.calls.length, 0);
  assert.equal((await payments.payPrintineIntent(owner, item.intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(state.calls[0].init.body, intent.payload_json);
  assert.equal(state.quoteCalls, 2, "new v2 confirmation checks current eligibility and exact frozen quote");
});
test("included fees may have unknown tax amounts while the payable USD quote remains complete", async t => {
  const { state, payments } = fixture(t), q = setUnified(state, includedQuote());
  const [review] = await payments.reviewPrintinePayments(owner, [orderId]);
  assert.ok(review.intentId); assert.equal(review.quote.parcel_tax_details[0].fees[0].estimated_cny_minor, null);
  assert.equal(q.totals.payable_total_minor, 1794);
  assert.equal((await payments.payPrintineIntent(owner, review.intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(state.calls[0].payload.amount_minor, 1794);
});
test("v2 refuses incomplete, ambiguous or transport-only quotes, unsafe arithmetic and tax/FX downgrade", async t => {
  const { state, payments, db } = fixture(t);
  const changes = [
    q => { q.contract = "transport-only"; }, q => { delete q.pricing_contract_version; }, q => { q.pricing_contract_version = 1; },
    q => { q.currency = "CNY"; }, q => { q.fc_quote_snapshot_hash = "missing"; }, q => { q.order_version++; },
    q => { q.source_totals.duty_prepaid_minor = null; }, q => { q.source_totals.known_payable_subtotal_minor--; },
    q => { q.totals.payable_total_minor += q.totals.other_minor; }, q => { q.totals.other_minor = 0; }, q => { q.totals.products_minor = Number.MAX_SAFE_INTEGER; },
    q => { q.parcel_tax_details = []; }, q => { q.parcel_tax_details[0].fees.pop(); }, q => { q.parcel_tax_details.push(structuredClone(q.parcel_tax_details[0])); },
    q => { q.parcel_tax_details[0].fees[1] = structuredClone(q.parcel_tax_details[0].fees[0]); },
    q => { q.parcel_tax_details[0].fees[0].responsibility = "unknown"; },
    q => { q.parcel_tax_details[0].fees[0].liability_status = "incomplete"; }, q => { q.parcel_tax_details[0].fees[0].compliance_status = "incomplete"; },
    q => { q.parcel_tax_details[0].fees[0].estimated_cny_minor = null; }, q => { q.parcel_tax_details[0].fees[0].prepaid_cny_minor--; },
    q => { q.conversion.buffer_exempt = []; }, q => { q.conversion.buffer_bps = 10001; }, q => { q.conversion.base_rate_decimal = "0"; },
    q => { q.expires_at = "invalid"; }, q => { q.expires_at = q.published_at; }, q => { q.expires_at = new Date(Date.now()+172800000).toISOString(); },
    q => { q.can_pay = true; },
  ];
  for (const change of changes) {
    const q = setUnified(state); change(q);
    assert.ok((await payments.reviewPrintinePayments(owner, [orderId]))[0].error, change.toString());
  }
  for (const change of [f => { f.compliance_status = "incomplete"; }, f => { f.calculation_status = "complete"; }, f => { f.prepaid_cny_minor = 1; }, f => { f.responsibility = "recipient"; }]) {
    const q = setUnified(state, includedQuote()); change(q.parcel_tax_details[0].fees[0]);
    assert.ok((await payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  }
  state.quote.quote = { currency: "CNY", amount_minor: 100, shipping_minor: 100, scope: "transport" };
  assert.ok((await payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n, 0); assert.equal(state.calls.length, 0);
});
test("v2 expiration, changed source, changed FX and changed order require a new review before payment", async t => {
  for (const change of [q => { q.fc_quote_snapshot_hash = "b".repeat(64); }, q => { q.conversion.version++; }, q => { q.order_version++; },
    q => { q.published_at = new Date(Date.now()-7200000).toISOString(); q.expires_at = new Date(Date.now()-1).toISOString(); }]) {
    const { state, payments } = fixture(t); setUnified(state);
    const [{ intentId }] = await payments.reviewPrintinePayments(owner, [orderId]); change(state.quote.quote);
    await assert.rejects(() => payments.payPrintineIntent(owner, intentId, { acceptedQuote: true }), e => e.status === 409);
    assert.equal(state.calls.length, 0);
  }
});
test("changing a v2 snapshot under the same identity is rejected; a new USD quote needs a new explicit confirmation", async t => {
  const { state, payments } = fixture(t); setUnified(state);
  const [first] = await payments.reviewPrintinePayments(owner, [orderId]);
  state.quote.quote.fc_quote_snapshot_hash = "b".repeat(64);
  assert.match((await payments.reviewPrintinePayments(owner, [orderId]))[0].error, /identity changed/);
  state.quote.quote.quote_id = "usd-new"; state.quote.quote.quote_version++;
  const [second] = await payments.reviewPrintinePayments(owner, [orderId]);
  assert.ok(second.intentId); assert.notEqual(second.intentId, first.intentId); assert.equal(state.calls.length, 0);
  await assert.rejects(() => payments.payPrintineIntent(owner, second.intentId), e => e.status === 400);
  assert.equal((await payments.payPrintineIntent(owner, second.intentId, { acceptedQuote: true })).state, "succeeded");
});
test("v2 unknown outcomes replay their exact frozen request after expiry or upstream closure; paid stays frozen", async t => {
  const { db, state, payments } = fixture(t); setUnified(state);
  const [{ intentId }] = await payments.reviewPrintinePayments(owner, [orderId]);
  state.fail = new Error("lost ACK");
  assert.equal((await payments.payPrintineIntent(owner, intentId, { acceptedQuote: true })).state, "unknown");
  const original = state.calls[0].init.body, calls = state.quoteCalls;
  t.mock.method(Date, "now", () => Date.parse(state.quote.quote.expires_at) + 1);
  state.quote.can_pay = false; state.quote.reason = "already_paid";
  const [resume] = await payments.reviewPrintinePayments(owner, [orderId]);
  assert.equal(resume.intentId, intentId); assert.equal(resume.resume, true);
  state.fail = null;
  assert.equal((await payments.payPrintineIntent(owner, intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(state.calls[1].init.body, original); assert.equal(state.quoteCalls, calls);
  assert.equal((await payments.payPrintineIntent(owner, intentId)).state, "succeeded");
  assert.equal(state.calls.length, 2); assert.equal(db.prepare("SELECT payload_json FROM printine_payment_intents").get().payload_json, original);
});
test("v2 frozen request tampering and Live connections fail without a payment call", async t => {
  for (const sql of ["UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.quote_snapshot_hash','bad')", "UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.accepted_quote',0)", "UPDATE printine_payment_intents SET amount_minor=1"]) {
    const { state, payments, db } = fixture(t); setUnified(state);
    const [{ intentId }] = await payments.reviewPrintinePayments(owner, [orderId]); db.exec(sql);
    await assert.rejects(() => payments.payPrintineIntent(owner, intentId, { acceptedQuote: true }), e => e.status === 409); assert.equal(state.calls.length, 0);
  }
  const { state, payments, db } = fixture(t); setUnified(state);
  state.connection.environment = "live"; db.exec("UPDATE printine_order_requests SET environment='live'");
  assert.match((await payments.reviewPrintinePayments(owner, [orderId]))[0].error, /Sandbox/); assert.equal(state.calls.length, 0);
});
test("v2 HTTP confirmation accepts only intent ID and explicit approval, never client source or amount overrides", async t => {
  const { state, load } = fixture(t); setUnified(state);
  const route = load(resolve("app/api/admin/orders/printine-payments/route.ts"));
  const request = body => Object.assign(new Request("https://shop.test/api/admin/orders/printine-payments", { method: "POST", headers: { "content-type": "application/json", "x-printine-request": "1", origin: "https://shop.test" }, body: JSON.stringify(body) }), { nextUrl: new URL("https://shop.test/api/admin/orders/printine-payments") });
  const review = await (await route.POST(request({ action: "review", orderIds: [orderId] }))).json(), intentId = review.items[0].intentId;
  assert.ok(intentId);
  assert.equal((await route.POST(request({ action: "pay", intentId }))).status, 400);
  assert.equal((await route.POST(request({ action: "pay", intentId, acceptedQuote: true, quote_snapshot_hash: "b".repeat(64) }))).status, 400);
  assert.equal(state.calls.length, 0);
  assert.equal((await route.POST(request({ action: "pay", intentId, acceptedQuote: true }))).status, 200);
  assert.equal(state.calls.length, 1);
});
test("contradictory v2 receipt source evidence stays uncertain and legacy unknown metadata stays replayable", async t => {
  const f = fixture(t); setUnified(f.state);
  const [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  f.state.handler = payload => Response.json({ data: { id: "remote", funding: { simulation: true, mode: "manual", status: "captured", review_required: false, currency: "USD", required_minor: 1970, reserved_minor: 0, captured_minor: 1970, refunded_minor: 0, version: 3 },
    payment_receipt: { id: "receipt", order_id: "remote", request_key: payload.request_key, quote_id: payload.quote_id, quote_version: payload.quote_version, currency: "USD", amount_minor: 1970, simulation: true, quote_snapshot_hash: "b".repeat(64) } } });
  assert.equal((await f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true })).state, "unknown"); assert.equal(f.state.saved.length, 0);
  const legacy = fixture(t); legacy.state.quote.quote.note = "historical extra metadata";
  const [old] = await legacy.payments.reviewPrintinePayments(owner, [orderId]); legacy.state.fail = new Error("lost ACK");
  assert.equal((await legacy.payments.payPrintineIntent(owner, old.intentId)).state, "unknown");
  const original = legacy.state.calls[0].init.body;
  legacy.state.quote.can_pay = false; legacy.state.quote.required_quote_revision = 2;
  assert.equal((await legacy.payments.reviewPrintinePayments(owner, [orderId]))[0].intentId, old.intentId);
  legacy.state.fail = null; assert.equal((await legacy.payments.payPrintineIntent(owner, old.intentId)).state, "succeeded");
  assert.equal(legacy.state.calls[1].init.body, original);
});
