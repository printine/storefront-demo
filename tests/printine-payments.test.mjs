import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { unifiedQuote, includedQuote, fcResponse, publicFixtures, fixtureNow } from "./helpers/fulfillment-quote.mjs";
const orderId="ord_11111111-1111-4111-8111-111111111111", groupId="fo_22222222-2222-4222-8222-222222222222";
const owner={id:"owner",name:"Store owner",role:"owner",status:"active"};
function fixture(t) {
  t.mock.method(Date, "now", () => fixtureNow);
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
        const remote = db.prepare("SELECT printine_order_id id FROM printine_order_requests").get().id;
        return Response.json({data:{id:remote,funding:{...funding,currency:payload.currency,required_minor:payload.amount_minor,status:"captured",captured_minor:payload.amount_minor},payment_receipt:{id:"receipt",order_id:remote,request_key:payload.request_key,quote_id:payload.quote_id,quote_version:payload.quote_version??payload.expected_version,currency:payload.currency,amount_minor:payload.amount_minor,simulation:true}}});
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

function setFcResponse(f, envelope = fcResponse()) {
  f.state.quote = structuredClone(envelope.data);
  f.db.prepare("UPDATE printine_order_requests SET printine_order_id=?").run(envelope.data.order_id);
  return f.state.quote.quote;
}
function setUnified(f, quote = unifiedQuote()) {
  setFcResponse(f);
  Object.assign(f.state.quote, { order_id: quote.order_id, current_order_version: quote.order_version, quote });
  f.db.prepare("UPDATE printine_order_requests SET printine_order_id=?").run(quote.order_id);
  return quote;
}
test("committed DC FC public fixtures work unchanged for prepaid, included, multi-parcel and incomplete responses", async t => {
  assert.equal(publicFixtures.test_data, true);
  assert.equal(publicFixtures.source.dc_commit, "66013f6d3b9d76d5a353845c63167fb23d2f5797");
  for (const scenario of publicFixtures.scenarios) {
    const f = fixture(t); setFcResponse(f, scenario.fc);
    const [review] = await f.payments.reviewPrintinePayments(owner, [orderId]);
    if (!scenario.fc.data.can_pay) {
      assert.ok(review.error, scenario.id); assert.equal(review.intentId, undefined);
      assert.equal(f.db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n, 0);
    } else {
      assert.deepEqual(review.quote, scenario.fc.data.quote, scenario.id);
      assert.ok(review.intentId, scenario.id); assert.equal(f.state.calls.length, 0);
      assert.equal((await f.payments.payPrintineIntent(owner, review.intentId, { acceptedQuote: true })).state, "succeeded", scenario.id);
      const body = f.state.calls[0].payload, q = scenario.fc.data.quote;
      assert.deepEqual(body, { contract: q.contract, pricing_contract_version: 2, request_key: body.request_key, quote_id: q.quote_id, quote_version: q.quote_version,
        order_version: q.order_version, quote_snapshot_hash: q.quote_snapshot_hash, amount_minor: q.totals.payable_total_minor, currency: "CNY", accepted_quote: true });
      assert.ok(!Object.hasOwn(body, "fc_quote_id"));
      assert.equal(f.state.calls[0].path, `/v1/orders/${q.order_id}/payments`);
    }
  }
});
test("v2 FC CNY review freezes identity, snapshot hash, order version and explicit acceptance without paying", async t => {
  const f = fixture(t), quote = setUnified(f);
  const [item] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  assert.deepEqual(item.quote, quote); assert.ok(item.intentId); assert.equal(f.state.calls.length, 0);
  const intent = f.db.prepare("SELECT * FROM printine_payment_intents").get(), body = JSON.parse(intent.payload_json);
  assert.equal(body.amount_minor, 13760); assert.equal(intent.currency, "CNY");
  assert.equal(body.quote_version, 2); assert.equal(body.order_version, 5);
  assert.equal(body.quote_snapshot_hash, quote.quote_snapshot_hash); assert.equal(body.fc_quote_id, undefined);
  await assert.rejects(() => f.payments.payPrintineIntent(owner, item.intentId), e => e.status === 400);
  assert.equal(f.state.calls.length, 0);
  assert.equal((await f.payments.payPrintineIntent(owner, item.intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(f.state.calls[0].init.body, intent.payload_json);
  assert.equal(f.state.quoteCalls, 2);
});
test("DC included fixture keeps unknown assessed tax and a complete CNY payable amount", async t => {
  const f = fixture(t), q = setFcResponse(f, fcResponse("case-05"));
  const [review] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  assert.ok(review.intentId); assert.equal(review.quote.parcels[0].fees[0].estimated_cny_minor, null);
  assert.equal(q.completeness.calculation, "not_calculated"); assert.equal(q.totals.payable_total_minor, 12500);
  assert.equal((await f.payments.payPrintineIntent(owner, review.intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(f.state.calls[0].payload.amount_minor, 12500);
});
test("v2 refuses MC USD, incomplete/transport/preview quotes, unsafe totals, missing bindings and tax downgrades", async t => {
  const f = fixture(t);
  const changes = [
    q => { q.contract = "transport-only"; }, q => { delete q.pricing_contract_version; }, q => { q.pricing_contract_version = 1; },
    q => { q.currency = "USD"; }, q => { q.fc_quote_id = q.quote_id; }, q => { q.quote_snapshot_hash = "missing"; }, q => { q.plan_hash = "bad"; },
    q => { q.order_version++; }, q => { q.order_id = "po_other"; }, q => { q.scope = "transport"; }, q => { q.coverage = ["customs_duty"]; },
    q => { q.excluded_domains = []; }, q => { q.expiry_kind = "estimate"; }, q => { q.quote_id = null; }, q => { q.published_at = null; },
    q => { q.totals.duty_prepaid_minor = null; }, q => { q.totals.known_payable_subtotal_minor--; }, q => { q.totals.payable_total_minor++; },
    q => { q.totals.products_minor = Number.MAX_SAFE_INTEGER; }, q => { q.product_lines = []; }, q => { q.product_lines[0].quantity++; },
    q => { q.product_lines.push(structuredClone(q.product_lines[0])); }, q => { q.product_lines[0].order_item_id = "foreign"; },
    q => { q.parcels = []; }, q => { q.parcels[0].shipping_sell_minor++; }, q => { q.parcels[0].fees.pop(); },
    q => { q.parcels.push(structuredClone(q.parcels[0])); }, q => { q.parcels[0].fees[1] = structuredClone(q.parcels[0].fees[0]); },
    q => { q.parcels[0].fees[0].responsibility = "unknown"; }, q => { q.parcels[0].fees[0].estimated_cny_minor = null; }, q => { q.parcels[0].fees[0].prepaid_cny_minor--; },
    q => { q.parcels[0].fees[0].compliance_status = "incomplete"; }, q => { q.parcels[0].fees[0].liability_status = "incomplete"; },
    ...["customs", "liability", "merchant_payable", "compliance", "overall"].map(key => q => { q.completeness[key] = "incomplete"; }),
    q => { q.issues = [{ code: "BLOCKED", parcel_id: null, order_item_id: null, fee_type: null, blocking: true }]; }, q => { q.can_pay = true; },
  ];
  for (const change of changes) {
    const q = setUnified(f); change(q);
    assert.ok((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error, change.toString());
  }
  for (const change of [fee => { fee.compliance_status = "incomplete"; }, fee => { fee.calculation_status = "complete"; }, fee => { fee.prepaid_cny_minor = 1; }, fee => { fee.responsibility = "recipient"; }]) {
    const q = setUnified(f, includedQuote()); change(q.parcels[0].fees[0]);
    assert.ok((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  }
  setUnified(f); delete f.state.quote.funding_version;
  assert.ok((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n, 0); assert.equal(f.state.calls.length, 0);
});
test("frozen FC expiry equals publication plus configured TTL capped by known deadline", async t => {
  const f = fixture(t);
  for (const change of [q => { q.expires_at = "invalid"; }, q => { q.quoted_at = "2026-02-31T00:00:00Z"; }, q => { q.expires_at = q.published_at; },
    q => { q.expires_at = "2026-12-04T12:03:00Z"; }, q => { q.validity_policy.preview_token_seconds = 301; }, q => { q.validity_policy.ttl_seconds = 59; },
    q => { q.validity_policy.known_rule_deadline = "2026-12-03T12:30:00Z"; }]) {
    const q = setUnified(f); change(q); assert.ok((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  }
  const q = setUnified(f); q.expires_at = q.validity_policy.known_rule_deadline = "2026-12-03T12:30:00Z";
  assert.ok((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].intentId);
});
test("requires a user request at the fixed 48-hour boundary and never initiates payment", async t => {
  const { db, state, payments } = fixture(t);
  const q = setUnified({ db, state });
  q.validity_policy = { id: "fulfillment-validity-fixed-48h", version: 1, ttl_seconds: 172800,
    preview_token_seconds: 300, known_rule_deadline: "2026-12-03T12:30:00Z" };
  q.expires_at = new Date(Date.parse(q.published_at) + 172_800_000).toISOString();
  t.mock.method(Date, "now", () => Date.parse(q.expires_at) - 1);
  assert.ok((await payments.reviewPrintinePayments(owner, [orderId]))[0].intentId);
  t.mock.method(Date, "now", () => Date.parse(q.expires_at));
  state.quote.can_pay = false;
  state.quote.reason = "quote_expired";
  assert.equal((await payments.reviewPrintinePayments(owner, [orderId]))[0].expiredQuoteId, undefined);
  state.quote.can_request_requote = true;
  const [entry] = await payments.reviewPrintinePayments(owner, [orderId]);
  assert.equal(entry.expiredQuoteId, q.quote_id);
  assert.equal(entry.intentId, undefined);
  assert.equal(state.calls.length, 0);
  await assert.rejects(() => payments.requestPrintineRequote({ ...owner, role: "staff" }, orderId, groupId, q.quote_id), e => e.status === 403);
  state.handler = payload => Response.json({ data: { request_id: "req", order_id: state.quote.order_id,
    quote_id: payload.quote_id, status: "pending", requested_at: q.expires_at, fulfilled_quote_id: null } });
  assert.deepEqual(await payments.requestPrintineRequote(owner, orderId, groupId, q.quote_id), { status: "pending" });
  assert.deepEqual(await payments.requestPrintineRequote(owner, orderId, groupId, q.quote_id), { status: "pending" });
  assert.equal(state.calls.length, 2);
  assert.ok(state.calls.every(call => call.path.endsWith("/requote-request")));
  assert.deepEqual(state.calls[0].payload, { quote_id: q.quote_id });
  assert.equal(state.calls[0].init.headers["idempotency-key"], state.calls[1].init.headers["idempotency-key"]);
  assert.equal(state.saved.length, 0);
});
test("allows an explicitly expired legacy CNY quote without a dependable deadline to be replaced", async t => {
  const { state, payments } = fixture(t);
  state.quote.quote.currency = "CNY";
  state.quote.can_pay = false;
  state.quote.reason = "quote_expired";
  assert.equal((await payments.reviewPrintinePayments(owner, [orderId]))[0].expiredQuoteId, undefined);
  state.quote.can_request_requote = true;
  for (const expires of [null, undefined, "malformed"]) {
    state.quote.quote.expires_at = expires;
    const [entry] = await payments.reviewPrintinePayments(owner, [orderId]);
    assert.equal(entry.expiredQuoteId, state.quote.quote.quote_id);
    assert.equal(entry.intentId, undefined);
  }
  state.quote.reason = "execution_hold";
  assert.equal((await payments.reviewPrintinePayments(owner, [orderId]))[0].expiredQuoteId, undefined);
  assert.equal(state.calls.length, 0);
});
test("uses a trustworthy legacy re-quote reference when the v2 response has no payable snapshot", async t => {
  const f = fixture(t);
  setUnified(f);
  f.state.quote.quote = null;
  f.state.quote.can_pay = false; f.state.quote.reason = "quote_expired";
  f.state.quote.requote_quote_id = "legacy_quote";
  const [entry] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  assert.equal(entry.expiredQuoteId, "legacy_quote");
  assert.equal(entry.intentId, undefined);
  assert.equal(f.state.calls.length, 0);
});
test("snapshot/plan/order changes and exact expiry require a new confirmation", async t => {
  for (const change of [q => { q.quote_snapshot_hash = "b".repeat(64); }, q => { q.plan_hash = "b".repeat(64); }, q => { q.order_version++; }]) {
    const f = fixture(t); setUnified(f);
    const [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]); change(f.state.quote.quote);
    await assert.rejects(() => f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true }), e => e.status === 409);
    assert.equal(f.state.calls.length, 0);
  }
  const f = fixture(t), q = setUnified(f), [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  t.mock.method(Date, "now", () => Date.parse(q.expires_at));
  await assert.rejects(() => f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true }), e => e.status === 409);
  assert.equal(f.state.calls.length, 0);
});
test("changing a frozen FC identity is rejected; a new FC quote requires explicit confirmation", async t => {
  const f = fixture(t); setUnified(f);
  const [first] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  f.state.quote.quote.quote_snapshot_hash = "b".repeat(64);
  assert.match((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error, /identity changed/);
  f.state.quote.quote.quote_id = "q_new"; f.state.quote.quote.quote_version++;
  const [second] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  assert.ok(second.intentId); assert.notEqual(second.intentId, first.intentId); assert.equal(f.state.calls.length, 0);
  await assert.rejects(() => f.payments.payPrintineIntent(owner, second.intentId), e => e.status === 400);
  assert.equal((await f.payments.payPrintineIntent(owner, second.intentId, { acceptedQuote: true })).state, "succeeded");
});
test("DC FC history and unknown retry preserve the frozen quote and exact request after expiry", async t => {
  const f = fixture(t), q = setUnified(f);
  const [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  f.state.fail = new Error("lost ACK");
  assert.equal((await f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true })).state, "unknown");
  const original = f.state.calls[0].init.body, calls = f.state.quoteCalls;
  t.mock.method(Date, "now", () => Date.parse(q.expires_at) + 1);
  f.state.quote.can_pay = false; f.state.quote.reason = "already_paid"; f.state.quote.current_order_version++;
  const [resume] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  assert.equal(resume.intentId, intentId); assert.equal(resume.resume, true); assert.deepEqual(resume.quote, q);
  f.state.fail = null;
  assert.equal((await f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true })).state, "succeeded");
  assert.equal(f.state.calls[1].init.body, original); assert.equal(f.state.quoteCalls, calls);
  assert.equal((await f.payments.payPrintineIntent(owner, intentId)).state, "succeeded");
  assert.equal(f.state.calls.length, 2); assert.deepEqual(JSON.parse(f.db.prepare("SELECT quote_json FROM printine_payment_intents").get().quote_json), q);
  const readOnly = fixture(t); setFcResponse(readOnly, { data: f.state.quote });
  assert.ok((await readOnly.payments.reviewPrintinePayments(owner, [orderId]))[0].error);
  assert.equal(readOnly.db.prepare("SELECT COUNT(*) n FROM printine_payment_intents").get().n, 0);
});
test("frozen CNY request tampering, foreign order and Live connections cannot pay", async t => {
  for (const sql of ["UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.quote_snapshot_hash','bad')", "UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.accepted_quote',0)", "UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.fc_quote_id','forged')", "UPDATE printine_payment_intents SET amount_minor=1", "UPDATE printine_order_requests SET printine_order_id='po_other'"]) {
    const f = fixture(t); setUnified(f); const [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]); f.db.exec(sql);
    await assert.rejects(() => f.payments.payPrintineIntent(owner, intentId, { acceptedQuote: true }), e => e.status === 409); assert.equal(f.state.calls.length, 0);
  }
  const f = fixture(t); setUnified(f); f.state.connection.environment = "live"; f.db.exec("UPDATE printine_order_requests SET environment='live'");
  assert.match((await f.payments.reviewPrintinePayments(owner, [orderId]))[0].error, /Sandbox/); assert.equal(f.state.calls.length, 0);
});
test("v2 HTTP confirmation accepts only intent ID and explicit approval, never client source overrides", async t => {
  const f = fixture(t); setUnified(f);
  const route = f.load(resolve("app/api/admin/orders/printine-payments/route.ts"));
  const request = body => Object.assign(new Request("https://shop.test/api/admin/orders/printine-payments", { method: "POST", headers: { "content-type": "application/json", "x-printine-request": "1", origin: "https://shop.test" }, body: JSON.stringify(body) }), { nextUrl: new URL("https://shop.test/api/admin/orders/printine-payments") });
  const review = await (await route.POST(request({ action: "review", orderIds: [orderId] }))).json(), intentId = review.items[0].intentId;
  assert.ok(intentId);
  assert.equal((await route.POST(request({ action: "pay", intentId }))).status, 400);
  assert.equal((await route.POST(request({ action: "pay", intentId, acceptedQuote: true, quote_snapshot_hash: "b".repeat(64) }))).status, 400);
  assert.equal(f.state.calls.length, 0);
  assert.equal((await route.POST(request({ action: "pay", intentId, acceptedQuote: true }))).status, 200);
  assert.equal(f.state.calls.length, 1);
});
test("contradictory CNY receipt evidence stays uncertain and legacy unknown metadata remains replayable", async t => {
  const f = fixture(t), q = setUnified(f);
  const [{ intentId }] = await f.payments.reviewPrintinePayments(owner, [orderId]);
  f.state.handler = payload => Response.json({ data: { id: q.order_id, funding: { simulation: true, mode: "manual", status: "captured", review_required: false, currency: "CNY", required_minor: 13760, reserved_minor: 0, captured_minor: 13760, refunded_minor: 0, version: 2 },
    payment_receipt: { id: "receipt", order_id: q.order_id, request_key: payload.request_key, quote_id: payload.quote_id, quote_version: payload.quote_version, currency: "CNY", amount_minor: 13760, simulation: true, quote_snapshot_hash: "b".repeat(64) } } });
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
