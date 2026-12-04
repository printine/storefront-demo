import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { securityFixture, owner, password, session, secondSession, orderId } from "./helpers/payment-security.mjs";
import { fcResponse } from "./helpers/fulfillment-quote.mjs";
const denies=async(fn,status=403)=>assert.rejects(async()=>fn(),error=>error.status===status);
async function reviewed(f) { return (await f.payments.reviewPrintinePayments(owner,[orderId]))[0].intentId; }
function grant(f,secret,id) { return f.security.authorizePrintinePayments(owner,session,[id],f.code(secret)).authorizations[0]; }

test("v2 payment grants bind source hash, quote versions and explicit acceptance; expired unknown retries preserve the body", async t => {
  const f = securityFixture(t), setup = await f.protect(), response = fcResponse();
  f.state.quoteResponse = response.data;
  f.db.prepare("UPDATE printine_order_requests SET printine_order_id=?").run(response.data.order_id);
  const id = await reviewed(f), first = grant(f, setup.secret, id);
  await assert.rejects(() => f.payments.payPrintineIntent(owner, id, { sessionToken: session, authorizationToken: first.token }), e => e.status === 400);
  assert.equal(f.state.calls.length, 0);
  f.state.failure = new Error("synthetic lost ACK");
  assert.equal((await f.payments.payPrintineIntent(owner, id, { sessionToken: session, authorizationToken: first.token, acceptedQuote: true })).state, "unknown");
  const original = f.state.calls[0].init.body;
  f.advance((Date.parse(response.data.quote.expires_at) - Date.now()) / 1000 + 1); f.state.quoteResponse.can_pay = false;
  const second = grant(f, setup.secret, id); f.state.failure = null;
  assert.equal((await f.payments.payPrintineIntent(owner, id, { sessionToken: session, authorizationToken: second.token, acceptedQuote: true })).state, "succeeded");
  assert.equal(f.state.calls[1].init.body, original);
});
test("v2 authorization cannot be transferred to a changed frozen CNY source even at the same CNY amount", async t => {
  const f = securityFixture(t), setup = await f.protect(), response = fcResponse();
  f.state.quoteResponse = response.data;
  f.db.prepare("UPDATE printine_order_requests SET printine_order_id=?").run(response.data.order_id);
  const id = await reviewed(f), proof = grant(f, setup.secret, id);
  f.db.exec("UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.quote_snapshot_hash','" + "b".repeat(64) + "'),quote_json=json_set(quote_json,'$.quote_snapshot_hash','" + "b".repeat(64) + "')");
  f.state.quoteResponse.quote.quote_snapshot_hash = "b".repeat(64);
  await assert.rejects(() => f.payments.payPrintineIntent(owner, id, { sessionToken: session, authorizationToken: proof.token, acceptedQuote: true }), e => e.status === 403);
  assert.equal(f.state.calls.length, 0);
});

test("enrollment encrypts secrets with the existing AES-GCM key and never returns them in status or audit",async t=>{
  const f=securityFixture(t);
  assert.equal(f.security.paymentSecurityStatus(owner).protectionRequired,false);
  await denies(()=>f.security.startAuthenticatorEnrollment(owner,session,"wrong"));
  const setup=await f.security.startAuthenticatorEnrollment(owner,session,password);
  const pending=f.db.prepare("SELECT * FROM admin_payment_security").get();
  assert.ok(pending.pending_encrypted_secret);assert.equal(JSON.stringify(pending).includes(setup.secret),false);
  assert.equal(JSON.parse(f.printine.revealCredential(pending.pending_encrypted_secret,"payment-totp/owner")).secret,setup.secret);
  assert.match(setup.otpAuthUri,/^otpauth:\/\/totp\//);assert.equal(setup.expiresAt,Date.now()/1000+600);
  await denies(()=>f.security.confirmAuthenticatorEnrollment(owner,secondSession,f.code(setup.secret)),409);
  const confirmed=f.security.confirmAuthenticatorEnrollment(owner,session,f.code(setup.secret));
  assert.equal(confirmed.status.authenticatorEnabled,true);assert.equal(confirmed.status.protectionRequired,false);
  assert.equal(confirmed.recoveryCodes.length,10);assert.equal(new Set(confirmed.recoveryCodes).size,10);
  const stored=JSON.stringify(f.db.prepare("SELECT * FROM admin_payment_security").get());
  assert.equal(stored.includes(setup.secret),false);for(const code of confirmed.recoveryCodes)assert.equal(stored.includes(code.replaceAll("-","")),false);
  const status=JSON.stringify(f.security.paymentSecurityStatus(owner)),audit=JSON.stringify(f.db.prepare("SELECT * FROM admin_security_events").all());
  assert.equal(status.includes("secret"),false);assert.equal(audit.includes(setup.secret),false);
});

test("setup expires and replacement requires the existing password and fresh TOTP",async t=>{
  const f=securityFixture(t),setup=await f.security.startAuthenticatorEnrollment(owner,session,password);
  f.advance(600);await denies(()=>f.security.confirmAuthenticatorEnrollment(owner,session,f.code(setup.secret)),409);
  const enrolled=await f.enroll();await denies(()=>f.security.startAuthenticatorEnrollment(owner,session,password));
  f.advance();await denies(()=>f.security.startAuthenticatorEnrollment(owner,session,"wrong",f.code(enrolled.secret)));
  assert.ok((await f.security.startAuthenticatorEnrollment(owner,session,password,f.code(enrolled.secret))).secret);
});

test("payment policy persists and both enable and disable require current password plus unused TOTP",async t=>{
  const f=securityFixture(t),setup=await f.enroll();
  await denies(()=>f.security.setPaymentProtection(owner,session,password,f.code(setup.secret),true,0));
  f.advance();await denies(()=>f.security.setPaymentProtection(owner,session,"wrong",f.code(setup.secret),true,0));
  const result=f.security.setPaymentProtection(owner,session,password,f.code(setup.secret),true,0);
  assert.equal(result.status.protectionRequired,true);assert.equal(result.status.policyVersion,1);
  assert.equal(f.db.prepare("SELECT require_2fa FROM store_payment_security_policy").get().require_2fa,1);
  await denies(()=>f.security.setPaymentProtection(owner,session,password,f.code(setup.secret),false,1));
  f.advance();await denies(()=>f.security.setPaymentProtection(owner,session,password,f.code(setup.secret),false,0),409);
  assert.equal(f.security.setPaymentProtection(owner,session,password,f.code(setup.secret),false,1).status.protectionRequired,false);
});

test("failed verification is persisted and throttles across operations",async t=>{
  const f=securityFixture(t);
  for(let index=0;index<5;index++)await denies(()=>f.security.startAuthenticatorEnrollment(owner,session,"wrong"));
  assert.equal(f.db.prepare("SELECT failures FROM admin_security_attempts").get().failures,5);
  await denies(()=>f.security.startAuthenticatorEnrollment(owner,session,password),429);
  f.advance(301);assert.ok((await f.security.startAuthenticatorEnrollment(owner,session,password)).secret);
});

test("password and one recovery code only permit replacement; policy remains enabled and codes are single-use",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f);
  await denies(()=>f.security.removeAuthenticator(owner,session,password,f.code(setup.secret)),409);
  await denies(()=>f.security.startAuthenticatorRecovery(owner,session,"wrong",setup.recoveryCodes[0]));
  const replacement=await f.security.startAuthenticatorRecovery(owner,session,password,setup.recoveryCodes[0]);
  assert.equal(f.security.paymentSecurityStatus(owner).protectionRequired,true);
  assert.equal(f.security.paymentSecurityStatus(owner).recoveryCodesRemaining,9);
  await denies(()=>f.security.startAuthenticatorRecovery(owner,session,password,setup.recoveryCodes[0]));
  await denies(()=>f.security.authorizePrintinePayments(owner,session,[id],setup.recoveryCodes[1]));
  await denies(()=>f.security.setPaymentProtection(owner,session,password,setup.recoveryCodes[1],false,1));
  const confirmed=f.security.confirmAuthenticatorEnrollment(owner,session,f.code(replacement.secret));
  assert.equal(confirmed.status.protectionRequired,true);assert.equal(confirmed.status.recoveryCodesRemaining,10);
  f.advance();await denies(()=>f.security.authorizePrintinePayments(owner,session,[id],f.code(setup.secret)));
  assert.equal(f.security.authorizePrintinePayments(owner,session,[id],f.code(replacement.secret)).authorizations.length,1);
});

test("authorization is a hashed three-minute grant bound to actor, live session and frozen payment",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),proof=grant(f,setup.secret,id);
  assert.equal(proof.expiresAt,Date.now()/1000+180);assert.match(proof.token,/^[A-Za-z0-9_-]{43}$/);
  const stored=f.db.prepare("SELECT * FROM admin_payment_authorizations").get();
  assert.equal(stored.token_hash,createHash("sha256").update(proof.token).digest("hex"));assert.equal(JSON.stringify(stored).includes(proof.token),false);
  assert.equal(stored.order_id,orderId);assert.equal(stored.amount_minor,1300);assert.equal(stored.currency,"USD");assert.equal(stored.action,"manual_fulfillment_payment");
  await assert.rejects(()=>f.payments.payPrintineIntent(owner,id,{sessionToken:secondSession,authorizationToken:proof.token}),e=>e.status===403);
  await assert.rejects(()=>f.payments.payPrintineIntent({...owner,id:"admin",role:"admin"},id,{sessionToken:"fixture-admin-session-token",authorizationToken:proof.token}),e=>e.status===403);
  assert.equal(f.state.calls.length,0);
  assert.equal((await f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:proof.token})).state,"succeeded");
  assert.ok(f.db.prepare("SELECT consumed_at FROM admin_payment_authorizations").get().consumed_at);
  await f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:proof.token});assert.equal(f.state.calls.length,1,"cached success does not execute another payment");
});

test("protected direct payment fails closed and concurrent reuse executes at most one upstream call",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f);
  await assert.rejects(()=>f.payments.payPrintineIntent(owner,id),e=>e.status===401);
  await assert.rejects(()=>f.payments.payPrintineIntent(owner,id,{sessionToken:session}),e=>e.status===403);
  const proof=grant(f,setup.secret,id),options={sessionToken:session,authorizationToken:proof.token};
  const results=await Promise.allSettled([f.payments.payPrintineIntent(owner,id,options),f.payments.payPrintineIntent(owner,id,options)]);
  assert.equal(f.state.calls.length,1);assert.equal(results.filter(item=>item.status==="fulfilled").length,1);assert.equal(results.find(item=>item.status==="rejected").reason.status,403);
});

test("expired grants, deleted sessions, changed policy and changed factor invalidate payment authorization",async t=>{
  for(const mutation of [f=>f.advance(180),f=>f.db.prepare("DELETE FROM admin_sessions WHERE token_hash=?").run(createHash("sha256").update(session).digest("hex")),f=>f.db.exec("UPDATE store_payment_security_policy SET version=version+1"),f=>f.db.exec("UPDATE admin_payment_security SET credential_version=credential_version+1")]){
    const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),proof=grant(f,setup.secret,id);mutation(f);
    await assert.rejects(()=>f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:proof.token}),e=>[401,403].includes(e.status));assert.equal(f.state.calls.length,0);
  }
});

test("altering order identity, currency, amount, action or App cannot reuse a grant",async t=>{
  for(const sql of ["UPDATE printine_order_requests SET printine_order_id='other'","UPDATE printine_payment_intents SET currency='CNY'","UPDATE printine_payment_intents SET amount_minor=1301","UPDATE printine_payment_intents SET payload_json=json_set(payload_json,'$.payment_action','other')","UPDATE printine_connection SET app_id='other'"]){
    const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),proof=grant(f,setup.secret,id);f.db.exec(sql);
    await assert.rejects(()=>f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:proof.token}),e=>[403,409].includes(e.status));assert.equal(f.state.calls.length,0);
  }
});

test("uncertain payment retry requires a fresh code and grant but retains the original idempotency key",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),first=grant(f,setup.secret,id);
  f.state.failure=new Error("fixture lost response");assert.equal((await f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:first.token})).state,"unknown");
  const original=f.state.calls[0].init;
  await assert.rejects(()=>f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:first.token}),e=>e.status===403);
  await denies(()=>f.security.authorizePrintinePayments(owner,session,[id],f.code(setup.secret)));
  f.advance();const second=grant(f,setup.secret,id);f.state.failure=null;
  assert.equal((await f.payments.payPrintineIntent(owner,id,{sessionToken:session,authorizationToken:second.token})).state,"succeeded");
  assert.equal(f.state.calls[1].init.body,original.body);assert.equal(f.state.calls[1].init.headers["idempotency-key"],original.headers["idempotency-key"]);
});

test("new security HTTP routes enforce role, origin, narrow bounded DTO and never echo secret errors",async t=>{
  const f=securityFixture(t),route=f.load("app/api/admin/settings/security/route.ts");
  assert.equal((await route.GET(f.request("settings/security",undefined,""))).status,401);
  assert.equal((await route.GET(f.request("settings/security",undefined,"fixture-staff-session-token"))).status,403);
  assert.equal((await route.POST(f.request("settings/security",{action:"start_enrollment",password},session,{origin:"https://other.test"}))).status,403);
  assert.equal((await route.POST(f.request("settings/security",{action:"start_enrollment",password,secret:"ignored"}))).status,400);
  assert.equal((await route.POST(f.request("settings/security",{action:"start_enrollment",password:"x".repeat(5000)}))).status,413);
  const start=await route.POST(f.request("settings/security",{action:"start_enrollment",password}));assert.equal(start.status,200);assert.match(start.headers.get("cache-control"),/no-store/);
  const setup=await start.json();assert.ok(setup.secret);
  assert.equal((await route.POST(f.request("settings/security",{action:"confirm_enrollment",code:f.code(setup.secret)}))).status,200);
  const read=await route.GET(f.request("settings/security"));assert.equal(read.status,200);assert.equal((await read.text()).includes(setup.secret),false);
});

test("payment HTTP authorize/pay never accept client amount, currency or an unbound recovery code",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),route=f.load("app/api/admin/orders/printine-payments/route.ts");
  assert.equal((await route.POST(f.request("orders/printine-payments",{action:"authorize",intentIds:[id],code:f.code(setup.secret),amount:1}))).status,400);
  const auth=await route.POST(f.request("orders/printine-payments",{action:"authorize",intentIds:[id],code:f.code(setup.secret)}));assert.equal(auth.status,200);
  const proof=(await auth.json()).authorizations[0];
  assert.equal((await route.POST(f.request("orders/printine-payments",{action:"pay",intentId:id,authorizationToken:proof.token,currency:"CNY"}))).status,400);
  assert.equal((await route.POST(f.request("orders/printine-payments",{action:"pay",intentId:id,authorizationToken:proof.token}))).status,200);
  assert.equal(f.state.calls.length,1);
});

test("corrupt encrypted configuration returns a generic error and enrollment cannot bypass it",async t=>{
  const f=securityFixture(t);await f.enroll();
  f.db.exec("UPDATE admin_payment_security SET encrypted_secret='fixture-corrupt-secret-that-must-not-echo'");
  const route=f.load("app/api/admin/settings/security/route.ts");
  const response=await route.POST(f.request("settings/security",{action:"start_enrollment",password,code:"123456"}));
  assert.equal(response.status,503);assert.doesNotMatch(await response.text(),/fixture-corrupt|decrypt|cipher|gcm/i);
  assert.equal(f.security.paymentSecurityStatus(owner).authenticatorEnabled,true);
});

test("a same-amount second intent cannot borrow another intent's approval",async t=>{
  const f=securityFixture(t),setup=await f.protect(),id=await reviewed(f),proof=grant(f,setup.secret,id);
  const other="pay_99999999-9999-4999-8999-999999999999";
  const original=f.db.prepare("SELECT * FROM printine_payment_intents WHERE id=?").get(id);
  const payload={...JSON.parse(original.payload_json),request_key:"payment-second-fixture",quote_id:"quote-2",expected_version:4};
  const secondQuote={...JSON.parse(original.quote_json),quote_id:"quote-2",quote_version:4};
  f.db.prepare("INSERT INTO printine_payment_intents(id,request_id,quote_id,quote_version,order_version,currency,amount_minor,request_key,payload_json,quote_json,actor_id,actor_name,created_at,updated_at) VALUES(?,'request','quote-2',4,4,'USD',1300,'payment-second-fixture',?,?,'owner','owner',1,1)").run(other,JSON.stringify(payload),JSON.stringify(secondQuote));
  await assert.rejects(()=>f.payments.payPrintineIntent(owner,other,{sessionToken:session,authorizationToken:proof.token}),e=>e.status===403);
  assert.equal(f.state.calls.length,0);
  assert.equal(f.db.prepare("SELECT consumed_at FROM admin_payment_authorizations").get().consumed_at,null);
});
